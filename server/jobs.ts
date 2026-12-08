import { db, runInTransaction } from './db.ts';
import { getBookedQtyForDateRange } from './helpers.ts';
import { cleanupOrphanedUploads } from './storage.ts';

let schedulerHandle: ReturnType<typeof setInterval> | null = null;
let maintenanceRunning = false;

export interface MaintenanceSummary {
  expiredReservations: number;
  returnDueReminders: number;
  overdueReminders: number;
  expiredListings: number;
  cleanedUploads: number;
}

export function runScheduledMaintenance(): MaintenanceSummary {
  if (maintenanceRunning) {
    return {
      expiredReservations: 0,
      returnDueReminders: 0,
      overdueReminders: 0,
      expiredListings: 0,
      cleanedUploads: 0,
    };
  }
  maintenanceRunning = true;

  let expiredReservations = 0;
  let returnDueReminders = 0;
  let overdueReminders = 0;
  let expiredListings = 0;
  let cleanedUploads = 0;
  let jobRunId: number | null = null;

  try {
    const jobIns = db
      .prepare(`INSERT INTO job_runs (job_name, status, details_json) VALUES ('scheduled_maintenance', 'running', '{}')`)
      .run();
    jobRunId = Number(jobIns.lastInsertRowid);

    runInTransaction(() => {
      // 1. Auto-release expired reservations that never completed QR handover
      const expiredTx = db
        .prepare(
          `SELECT id, resource_id, borrower_id, owner_id, quantity, tx_code
           FROM transactions
           WHERE status IN ('reserved', 'handover_pending')
             AND reservation_expires_at IS NOT NULL
             AND datetime(reservation_expires_at) < datetime('now')`
        )
        .all() as Array<{
        id: number;
        resource_id: number;
        borrower_id: number;
        owner_id: number;
        quantity: number;
        tx_code: string;
      }>;

      for (const tx of expiredTx) {
        db.prepare(`UPDATE transactions SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`).run(tx.id);
        db.prepare(`UPDATE reservations SET status = 'expired' WHERE transaction_id = ?`).run(tx.id);
        const resRow = db
          .prepare('SELECT quantity FROM resources WHERE id = ?')
          .get(tx.resource_id) as { quantity: number } | undefined;
        if (resRow) {
          const today = new Date().toISOString().slice(0, 10);
          const remainingBooked = getBookedQtyForDateRange(tx.resource_id, today, today);
          const nextAvail = Math.max(0, resRow.quantity - remainingBooked);
          db.prepare(
            `UPDATE resources
             SET available_qty = ?,
                 status = CASE WHEN ? > 0 AND status IN ('reserved', 'borrowed') THEN 'available' ELSE status END,
                 updated_at = datetime('now')
             WHERE id = ?`
          ).run(nextAvail, nextAvail, tx.resource_id);
        }
        const alreadyNotified = db
          .prepare(`SELECT 1 FROM notifications WHERE user_id = ? AND type = 'reservation_expired' AND link_id = ?`)
          .get(tx.borrower_id, tx.id);
        if (!alreadyNotified) {
          db.prepare(
            `INSERT INTO notifications (user_id, type, title, body, link_view, link_id)
             VALUES (?, 'reservation_expired', 'Reservation expired', ?, 'activity', ?)`
          ).run(
            tx.borrower_id,
            `Reservation ${tx.tx_code} expired before QR handover and was released back to the marketplace.`,
            tx.id
          );
        }
        expiredReservations++;
      }

      // 2. Return due soon reminders (due today or tomorrow, deduplicated within 24h)
      const dueSoonList = db
        .prepare(
          `SELECT t.id, t.tx_code, t.borrower_id, t.due_date, r.title
           FROM transactions t
           JOIN resources r ON r.id = t.resource_id
           WHERE t.status = 'active'
             AND date(t.due_date) BETWEEN date('now') AND date('now', '+1 day')
             AND NOT EXISTS (
               SELECT 1 FROM notifications n
               WHERE n.user_id = t.borrower_id
                 AND n.type = 'return_due_soon'
                 AND n.link_id = t.id
                 AND datetime(n.created_at) > datetime('now', '-24 hours')
             )`
        )
        .all() as Array<{ id: number; tx_code: string; borrower_id: number; due_date: string; title: string }>;

      for (const ds of dueSoonList) {
        db.prepare(
          `INSERT INTO notifications (user_id, type, title, body, link_view, link_id)
           VALUES (?, 'return_due_soon', 'Upcoming return reminder', ?, 'activity', ?)`
        ).run(
          ds.borrower_id,
          `Reminder: "${ds.title}" (${ds.tx_code}) is due on ${ds.due_date}. Open Activity to start QR return.`,
          ds.id
        );
        returnDueReminders++;
      }

      // 3. Overdue transaction reminders (max 1 reminder per 24h per transaction)
      const overdueList = db
        .prepare(
          `SELECT t.id, t.tx_code, t.borrower_id, t.due_date, r.title
           FROM transactions t
           JOIN resources r ON r.id = t.resource_id
           WHERE t.status = 'active'
             AND date(t.due_date) < date('now')
             AND NOT EXISTS (
               SELECT 1 FROM notifications n
               WHERE n.user_id = t.borrower_id
                 AND n.type = 'overdue_reminder'
                 AND n.link_id = t.id
                 AND datetime(n.created_at) > datetime('now', '-24 hours')
             )`
        )
        .all() as Array<{ id: number; tx_code: string; borrower_id: number; due_date: string; title: string }>;

      for (const od of overdueList) {
        db.prepare(
          `INSERT INTO notifications (user_id, type, title, body, link_view, link_id)
           VALUES (?, 'overdue_reminder', 'Return overdue reminder', ?, 'activity', ?)`
        ).run(
          od.borrower_id,
          `Your borrowed item "${od.title}" (${od.tx_code}) was due on ${od.due_date}. Please initiate QR return promptly.`,
          od.id
        );
        overdueReminders++;
      }

      // 4. Listing expiration
      const expRes = db
        .prepare(
          `UPDATE resources
           SET status = 'expired', updated_at = datetime('now')
           WHERE status = 'available'
             AND expires_at IS NOT NULL
             AND datetime(expires_at) < datetime('now')`
        )
        .run();
      expiredListings = Number(expRes.changes);
    });

    cleanedUploads = cleanupOrphanedUploads(24);
    const details = { expiredReservations, returnDueReminders, overdueReminders, expiredListings, cleanedUploads };
    if (jobRunId !== null) {
      db.prepare(
        `UPDATE job_runs SET status = 'success', details_json = ?, finished_at = datetime('now') WHERE id = ?`
      ).run(JSON.stringify(details), jobRunId);
    }
  } catch (err) {
    console.error('Background maintenance tick error:', err);
    if (jobRunId !== null) {
      db.prepare(
        `UPDATE job_runs SET status = 'error', details_json = ?, finished_at = datetime('now') WHERE id = ?`
      ).run(JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }), jobRunId);
    }
  } finally {
    maintenanceRunning = false;
  }

  return { expiredReservations, returnDueReminders, overdueReminders, expiredListings, cleanedUploads };
}

export function startBackgroundScheduler(): ReturnType<typeof setInterval> {
  if (schedulerHandle) {
    return schedulerHandle;
  }
  runScheduledMaintenance();
  schedulerHandle = setInterval(runScheduledMaintenance, 60_000);
  if (typeof schedulerHandle.unref === 'function') {
    schedulerHandle.unref();
  }
  return schedulerHandle;
}

export function stopBackgroundScheduler(): void {
  if (schedulerHandle) {
    clearInterval(schedulerHandle);
    schedulerHandle = null;
  }
}
