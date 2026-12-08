// Keep dependent payout writes in one D1 transaction. A guarded update that
// affects zero rows is not a SQL error by itself, so the following statements
// must also check its outcome before a successful commit is possible.
const DEBIT = `
    UPDATE users SET balance = balance - ?
    WHERE id = ? AND status = 'active'
      AND typeof(balance) IN ('integer', 'real')
      AND balance >= ? AND balance <= 1.7976931348623157e308
      AND balance - ? < balance
      AND EXISTS (
          SELECT 1 FROM payout_method_settings
          WHERE method = ? AND enabled = 1
            AND minimum_amount >= 0 AND minimum_amount <= ?
      )`;

const INSERT_REQUEST = `
    INSERT INTO withdrawals (user_id, amount, method, payment_details, status)
    SELECT ?, ?, ?, ?, 'pending' WHERE changes() = 1`;

// Deliberately raise a SQLite error on an incomplete transaction, rather than
// committing a lone debit or refund. CASE evaluates only the selected branch.
// D1 rolls back the complete batch if this assertion raises an error.
const CHECK_DEBIT = `
    SELECT CASE WHEN changes() = 1 AND EXISTS (SELECT 1 FROM users WHERE id = ?)
        THEN (SELECT balance FROM users WHERE id = ?)
        ELSE json('withdrawal transaction conflict') END AS balance`;

const REJECT = `
    UPDATE withdrawals
    SET status = 'rejected', processed_at = CURRENT_TIMESTAMP,
        processed_by = ?, rejection_reason = ?
    WHERE id = ? AND status = ? AND user_id = ? AND amount = ?
      AND status IN ('pending', 'approved') AND amount > 0
      AND EXISTS (
          SELECT 1 FROM users WHERE id = withdrawals.user_id
            AND typeof(balance) IN ('integer', 'real')
            AND balance + withdrawals.amount > balance
            AND balance + withdrawals.amount <= 1.7976931348623157e308
      )`;

const REFUND = `
    UPDATE users SET balance = balance + ?
    WHERE id = ? AND changes() = 1`;

const CHECK_REFUND = `
    SELECT CASE WHEN changes() = 1 THEN 1
        ELSE json('withdrawal refund conflict') END AS refunded`;

export function isWithdrawalConflict(error) {
    return /malformed JSON/i.test(String(error?.message || ''));
}

export async function createWithdrawal(db, userId, amount, method, detailsJson) {
    const result = await db.batch([
        db.prepare(DEBIT).bind(amount, userId, amount, amount, method, amount),
        db.prepare(INSERT_REQUEST).bind(userId, amount, method, detailsJson),
        db.prepare(CHECK_DEBIT).bind(userId, userId)
    ]);
    const balance = result?.[2]?.results?.[0]?.balance;
    if (result?.[0]?.meta?.changes !== 1 || result?.[1]?.meta?.changes !== 1 ||
        typeof balance !== 'number' || !Number.isFinite(balance)) {
        throw new Error('Withdrawal transaction result could not be verified');
    }
    return balance;
}

export async function rejectWithdrawal(db, row, adminId, reason) {
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Invalid stored withdrawal amount');
    const result = await db.batch([
        db.prepare(REJECT).bind(adminId, reason, row.id, row.status, row.user_id, amount),
        db.prepare(REFUND).bind(amount, row.user_id),
        db.prepare(CHECK_REFUND)
    ]);
    if (result?.[0]?.meta?.changes !== 1 || result?.[1]?.meta?.changes !== 1 ||
        result?.[2]?.results?.[0]?.refunded !== 1) {
        throw new Error('Withdrawal refund result could not be verified');
    }
}
