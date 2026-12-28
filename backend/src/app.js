const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const errorHandler = require('./middleware/errorHandler');

const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const receiptRoutes = require('./routes/receiptRoutes');
const schemaRoutes = require('./routes/schemaRoutes');
const bulkRoutes = require('./routes/bulkRoutes');
const templateRoutes = require('./routes/templateRoutes');
const verificationRoutes = require('./routes/verificationRoutes');

const app = express();

app.use(
  cors({
    origin: (origin, cb) => {
      if (
        !origin ||
        origin === env.clientUrl ||
        origin.endsWith('.vercel.app') ||
        env.nodeEnv === 'development'
      ) {
        return cb(null, true);
      }
      return cb(new Error('CORS policy blocked this origin'));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    service: 'Secure Fee Receipt Generation & Verification System',
    team: '23B-CSM-IDS-7',
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/receipts', receiptRoutes);
app.use('/api/ssi', schemaRoutes);
app.use('/api/bulk', bulkRoutes);
app.use('/api/templates', templateRoutes);
app.use('/api/verification', verificationRoutes);

app.use('/api/*', (req, res) => {
  res.status(404).json({ success: false, message: `API route not found: ${req.method} ${req.originalUrl}` });
});

app.use(errorHandler);

module.exports = app;
