const { contextBridge, ipcRenderer } = require('electron')

let pendingBillingNavigation = ''
const billingNavigationListeners = new Set()
ipcRenderer.on('billing:navigate', (_event, section) => {
  pendingBillingNavigation = String(section || '')
  for (const listener of billingNavigationListeners) listener(pendingBillingNavigation)
})

contextBridge.exposeInMainWorld('overheadDesktop', {
  deploymentMode: 'desktop',
  deploymentVariant: 'server',
  integrityReport: () => ipcRenderer.invoke('integrity-report'),
  onSecurityLock: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('security-lock', listener)
    return () => ipcRenderer.removeListener('security-lock', listener)
  },
})

contextBridge.exposeInMainWorld('overheadBackend', {
  health: () => ipcRenderer.invoke('backend:health'),
  bootstrap: () => ipcRenderer.invoke('backend:bootstrap'),
  register: (payload) => ipcRenderer.invoke('auth:register', payload),
  registerCustomerAccess: (payload) => ipcRenderer.invoke('auth:register-customer', payload),
  signIn: (payload) => ipcRenderer.invoke('auth:sign-in', payload),
  checkSignInUsername: (payload) => ipcRenderer.invoke('auth:check-username', payload),
  requestPasswordResetEmail: (payload) => ipcRenderer.invoke('auth:request-password-reset', payload),
  rememberedSignIn: () => ipcRenderer.invoke('auth:remembered-sign-in'),
  resumeSession: () => ipcRenderer.invoke('auth:resume-session'),
  verifyEmail: (payload) => ipcRenderer.invoke('auth:verify-email', payload),
  lockSession: (sessionId) => ipcRenderer.invoke('session:lock', sessionId),
  updateSetting: (payload) => ipcRenderer.invoke('settings:update', payload),
  openStripeAuthorization: () => ipcRenderer.invoke('stripe:open-authorization'),
  saveStripeConnection: (payload) => ipcRenderer.invoke('stripe:save-connection', payload),
  importStripeSnapshot: (payload) => ipcRenderer.invoke('stripe:import-snapshot', payload),
  syncStripeBilling: () => ipcRenderer.invoke('stripe:sync-billing'),
  saveBillingProfile: (payload) => ipcRenderer.invoke('billing:save-profile', payload),
  createEmbeddedCheckout: (payload) => ipcRenderer.invoke('billing:create-embedded-checkout', payload),
  startFreeGoldTrial: (payload) => ipcRenderer.invoke('billing:start-free-gold-trial', payload),
  cancelSubscriptionWithUnusedTimeRefund: () => ipcRenderer.invoke('billing:cancel-with-unused-time-refund'),
  getRemoteEntitlements: () => ipcRenderer.invoke('billing:get-entitlements'),
  getRemoteBillingActivity: () => ipcRenderer.invoke('billing:get-activity'),
  createSubscriptionReceipt: () => ipcRenderer.invoke('billing:create-receipt'),
  refreshUserLicense: (payload) => ipcRenderer.invoke('licenses:refresh-user', payload),
  createEmployeeLicense: (payload) => ipcRenderer.invoke('employee-licenses:create', payload),
  updateEmployeeLicense: (payload) => ipcRenderer.invoke('employee-licenses:update', payload),
  notifyLicenseUpdated: () => ipcRenderer.send('billing:license-updated'),
  onBillingNavigate: (callback) => {
    billingNavigationListeners.add(callback)
    if (pendingBillingNavigation) {
      callback(pendingBillingNavigation)
      pendingBillingNavigation = ''
    }
    return () => billingNavigationListeners.delete(callback)
  },
})
