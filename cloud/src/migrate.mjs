import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { config } from './config.mjs';
const cfg = config();
if (!cfg.database) throw new Error('TOMNY_HUB_DATABASE_URL required');
const pool = new pg.Pool({connectionString:cfg.database});
try {
  for(const file of ['001_devices.sql','002_workspace_tasks.sql','003_cloud_jobs.sql',
    '004_cloud_files.sql','005_operations.sql','006_device_inbox.sql','007_fishing.sql',
    '008_object_storage.sql','009_connectors.sql','010_workflows.sql','011_push.sql',
    '012_job_context.sql',
    '013_oauth_mcp.sql',
    '015_headless_jobs.sql',
    '017_event_headless.sql','018_compute_entitlements.sql',
    '019_runtime_recovery_local_channel.sql','020_reminder_cancel.sql','021_job_stream.sql','022_stream_push.sql']){
    await pool.query(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  }
}
finally { await pool.end(); }
