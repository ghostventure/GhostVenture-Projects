// Standalone OBS entry point. It shares the secured Billing service implementation,
// but has its own Linux application identity, data directory, and update channel.
process.env.OVERHEAD_DEPLOYMENT_MODE = 'obs'
if (!process.argv.includes('--billing')) process.argv.push('--billing')
require('./electron-main.cjs')
