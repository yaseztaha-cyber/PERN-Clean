const logger = require('../utils/logger');

const attempts = new Map();
let limiterSeq = 0;

// One bucket per limiter instance. Keying only on IP made every auth limiter
// (login 5/min, register 3/h, forgot-password 3/h, 2FA 5/min) share a single
// counter array: three logins could block registration, and a 2FA attempt
// consumed the login budget. The sequence keeps two limiters with identical
// budgets (login and 2FA are both 5/min) independent too.
function authRateLimiter(maxAttempts, windowMs) {
  const bucket = `auth:${maxAttempts}:${windowMs}:${++limiterSeq}`;
  return (req, res, next) => {
    const key = `${bucket}:${req.ip}`;
    const now = Date.now();
    
    if (!attempts.has(key)) {
      attempts.set(key, []);
    }
    
    const timestamps = attempts.get(key);
    // Remove expired entries
    while (timestamps.length > 0 && timestamps[0] < now - windowMs) {
      timestamps.shift();
    }
    
    if (timestamps.length >= maxAttempts) {
      const retryAfter = Math.ceil((timestamps[0] + windowMs - now) / 1000);
      res.setHeader('Retry-After', retryAfter);
      return res.status(429).json({
        success: false,
        error: { code: 'RATE_LIMITED', message: `Too many attempts. Try again in ${retryAfter}s.` }
      });
    }
    
    timestamps.push(now);
    next();
  };
}

// Cleanup stale entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, timestamps] of attempts) {
    while (timestamps.length > 0 && timestamps[0] < now - 3600000) timestamps.shift();
    if (timestamps.length === 0) attempts.delete(key);
  }
}, 300000).unref();

module.exports = { authRateLimiter };
// Test-only hook: clears per-IP buckets so a rate-limit test cannot exhaust
// the shared limiter state for unrelated suites in the same process.
module.exports.__resetAuthAttempts = () => attempts.clear();
