const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const config = require('./config/env');
const routes = require('./routes');
const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');
const AppError = require('./utils/AppError');

const app = express();
// Behind a load balancer, set TRUST_PROXY to the number of proxy hops so rate limits see the real client IP.
if (config.security.trustProxy) app.set('trust proxy', /^\d+$/.test(config.security.trustProxy) ? Number(config.security.trustProxy) : config.security.trustProxy);

app.use(helmet());
app.use(
  cors({
    origin(origin, cb) {
      // Allow non-browser clients (no Origin header) and configured CMS origins.
      if (!origin || config.corsOrigins.includes(origin)) return cb(null, true);
      return cb(new AppError(`Origin not allowed by CORS: ${origin}`, 403, 'CORS_FORBIDDEN'));
    },
  })
);
// The CMS document and bulk imports may be larger than ordinary bodies (the document validator allows 5 MB). Matched first, so it wins.
app.use(`${config.apiPrefix}/admin/cms`, express.json({ limit: '5mb' }));
app.use(express.json({ limit: '1mb' }));

app.use(config.apiPrefix, routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
