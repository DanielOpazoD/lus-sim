import base from './playwright.config';
export default { ...base, timeout: 400_000, retries: 0, fullyParallel: true, reporter: [['list']], use: { ...base.use, channel: 'chromium', trace: 'off' as const } };
