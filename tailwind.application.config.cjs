// Adapted from upstream tailwind.application.config.js (DocuSeal) — content globs point at this repo's
// server-rendered view templates and copied Vue apps.
const baseConfigs = require('./tailwind.config.cjs')

module.exports = {
  ...baseConfigs,
  content: [
    './app/javascript/**/*.{js,vue}',
    './src/views/**/*.ts',
    './src/ui/**/*.js'
  ]
}
