const pino = require('pino');

const enabled = !['false', '0', 'off'].includes(String(process.env.LOG_ENABLED || 'true').toLowerCase());
const level = process.env.LOG_LEVEL || (process.env.NODE_ENV === 'production' ? 'info' : 'debug');

const logger = pino({
  level,
  enabled,
  base: { pid: undefined, hostname: undefined },
  redact: {
    paths: ['req.headers.cookie', 'headers.Cookie', 'headers.cookie', 'url', '*.url'],
    censor: '[REDACTED]',
  },
});

module.exports = logger;
