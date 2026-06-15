import { describe, it, expect } from 'vitest';
import type { Job } from '../types.js';
import { JobType, JobStatus } from '../ztypes.js';

describe('Job row type', () => {
  it('parses a job row literal matching the jobs columns verbatim', () => {
    const row: Job = {
      id: '00000000-0000-0000-0000-000000000000',
      type: 'vision_catalog',
      status: 'queued',
      priority: 0,
      payload: {},
      dedupe_key: null,
      run_after: new Date(0),
      attempts: 0,
      max_attempts: 5,
      locked_by: null,
      last_error: null,
      created_at: new Date(0),
      started_at: null,
      finished_at: null,
    };
    expect(JobType.parse(row.type)).toBe('vision_catalog');
    expect(JobStatus.parse(row.status)).toBe('queued');
    expect(row.max_attempts).toBe(5);
  });
});
