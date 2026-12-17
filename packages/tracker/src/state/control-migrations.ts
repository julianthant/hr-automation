export const controlMigrations = [
  {

    version: 7,
    sql: String.raw`
DROP INDEX IF EXISTS tasks_status_idx;
ALTER TABLE tasks DROP COLUMN status;
ALTER TABLE task_attempts DROP COLUMN status;
    `,
  },
  {
    version: 8,
    sql: String.raw`ALTER TABLE items ADD COLUMN latest_empl_id TEXT;`,
  },
  {

    version: 9,
    sql: String.raw`
ALTER TABLE runs ADD COLUMN terminal_at TEXT;
CREATE INDEX IF NOT EXISTS idx_runs_terminal_at ON runs(terminal_at);
    `,
  },
  {

    version: 10,
    sql: String.raw`
UPDATE items
SET resolved_prep = 0
WHERE workflow = 'ocr'
  AND resolved_prep = 1
  AND NOT (latest_status = 'failed' AND latest_step = 'discarded');
    `,
  },
  {

    version: 11,
    sql: String.raw`
ALTER TABLE tasks ADD COLUMN original_input_json TEXT;
    `,
  },
  {

    version: 12,
    sql: String.raw`
CREATE INDEX IF NOT EXISTS tasks_parent_run_idx
  ON tasks(parent_run_id) WHERE parent_run_id IS NOT NULL;
    `,
  },
  {

    version: 13,
    sql: String.raw`
ALTER TABLE tasks ADD COLUMN claim_generation INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {

    version: 14,
    sql: String.raw`
CREATE TABLE worker_commands_v14 (
  command_id TEXT PRIMARY KEY,
  command_type TEXT NOT NULL CHECK (
    command_type IN (
      'cancel_task',
      'retry_task',
      'drain_worker',
      'stop_worker',
      'force_stop_task',
      'kill_browser',
      'refresh_browser',
      'focus_browser',
      'force_kill_worker',
      'health_check'
    )
  ),
  state TEXT NOT NULL CHECK (
    state IN (
      'queued',
      'acknowledged',
      'completed',
      'failed',
      'cancelled'
    )
  ),
  workflow TEXT,
  target_worker_id TEXT REFERENCES workers(worker_id) ON DELETE SET NULL,
  target_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  target_attempt_id TEXT REFERENCES task_attempts(id) ON DELETE SET NULL,
  target_browser_process_id TEXT REFERENCES browser_processes(browser_process_id) ON DELETE SET NULL,
  requested_by TEXT NOT NULL DEFAULT 'dashboard',
  requested_at TEXT NOT NULL,
  acknowledged_at TEXT,
  completed_at TEXT,
  error TEXT,
  payload_json TEXT
);

INSERT INTO worker_commands_v14 SELECT * FROM worker_commands;
DROP TABLE worker_commands;
ALTER TABLE worker_commands_v14 RENAME TO worker_commands;

CREATE INDEX IF NOT EXISTS worker_commands_worker_state_idx
  ON worker_commands(target_worker_id, state, requested_at);

CREATE INDEX IF NOT EXISTS worker_commands_task_state_idx
  ON worker_commands(target_task_id, state, requested_at);
    `,
  },
  {

    version: 15,
    sql: String.raw`
CREATE TABLE worker_commands_v15 (
  command_id TEXT PRIMARY KEY,
  command_type TEXT NOT NULL CHECK (
    command_type IN (
      'cancel_task',
      'retry_task',
      'drain_worker',
      'stop_worker',
      'force_stop_task',
      'kill_browser',
      'refresh_browser',
      'reopen_browser',
      'focus_browser',
      'force_kill_worker',
      'health_check'
    )
  ),
  state TEXT NOT NULL CHECK (
    state IN (
      'queued',
      'acknowledged',
      'completed',
      'failed',
      'cancelled'
    )
  ),
  workflow TEXT,
  target_worker_id TEXT REFERENCES workers(worker_id) ON DELETE SET NULL,
  target_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  target_attempt_id TEXT REFERENCES task_attempts(id) ON DELETE SET NULL,
  target_browser_process_id TEXT REFERENCES browser_processes(browser_process_id) ON DELETE SET NULL,
  requested_by TEXT NOT NULL DEFAULT 'dashboard',
  requested_at TEXT NOT NULL,
  acknowledged_at TEXT,
  completed_at TEXT,
  error TEXT,
  payload_json TEXT
);

INSERT INTO worker_commands_v15 SELECT * FROM worker_commands;
DROP TABLE worker_commands;
ALTER TABLE worker_commands_v15 RENAME TO worker_commands;

CREATE INDEX IF NOT EXISTS worker_commands_worker_state_idx
  ON worker_commands(target_worker_id, state, requested_at);

CREATE INDEX IF NOT EXISTS worker_commands_task_state_idx
  ON worker_commands(target_task_id, state, requested_at);
    `,
  },
  {

    version: 16,
    sql: String.raw`
CREATE TABLE worker_commands_v16 (
  command_id TEXT PRIMARY KEY,
  command_type TEXT NOT NULL CHECK (
    command_type IN (
      'cancel_task',
      'retry_task',
      'drain_worker',
      'stop_worker',
      'force_stop_task',
      'kill_browser',
      'refresh_browser',
      'reopen_browser',
      'focus_browser',
      'set_auto_recovery',
      'force_kill_worker',
      'health_check'
    )
  ),
  state TEXT NOT NULL CHECK (
    state IN (
      'queued',
      'acknowledged',
      'completed',
      'failed',
      'cancelled'
    )
  ),
  workflow TEXT,
  target_worker_id TEXT REFERENCES workers(worker_id) ON DELETE SET NULL,
  target_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  target_attempt_id TEXT REFERENCES task_attempts(id) ON DELETE SET NULL,
  target_browser_process_id TEXT REFERENCES browser_processes(browser_process_id) ON DELETE SET NULL,
  requested_by TEXT NOT NULL DEFAULT 'dashboard',
  requested_at TEXT NOT NULL,
  acknowledged_at TEXT,
  completed_at TEXT,
  error TEXT,
  payload_json TEXT
);

INSERT INTO worker_commands_v16 SELECT * FROM worker_commands;
DROP TABLE worker_commands;
ALTER TABLE worker_commands_v16 RENAME TO worker_commands;

CREATE INDEX IF NOT EXISTS worker_commands_worker_state_idx
  ON worker_commands(target_worker_id, state, requested_at);

CREATE INDEX IF NOT EXISTS worker_commands_task_state_idx
  ON worker_commands(target_task_id, state, requested_at);
    `,
  },
];
