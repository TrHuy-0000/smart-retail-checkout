// Cấu hình Node-RED cho gateway Smart Checkout.
// Chạy: cd node-red && npm install && npm start
//   Editor:    http://localhost:1880
//   Dashboard: http://localhost:1880/ui
module.exports = {
  flowFile: "flows.json",
  flowFilePretty: true,
  credentialSecret: false, // flow không chứa mật khẩu (broker public không cần đăng nhập)

  uiPort: process.env.PORT || 1880,
  uiHost: "127.0.0.1", // chỉ mở trên máy này – editor không có mật khẩu

  diagnostics: { enabled: false, ui: false },
  telemetry: { enabled: false },
  editorTheme: { projects: { enabled: false } },

  logging: { console: { level: "info", metrics: false, audit: false } },
  ui: { path: "ui" },
  functionGlobalContext: {},
};
