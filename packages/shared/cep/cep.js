const SystemPath = { EXTENSION: 'extension', HOST_APPLICATION: 'hostApplication' };

class CSEvent {
  constructor(type, scope, appId, extensionId) { Object.assign(this, { type, scope, appId, extensionId, data: '' }); }
}

class CSInterface {
  get cep() { return window.__adobe_cep__; }
  evalScript(code, done) { this.cep.evalScript(code, done || (() => {})); }
  getSystemPath(kind) { return decodeURIComponent(this.cep.getSystemPath(kind)).replace(/^file:\/\/(\/(?=[A-Za-z]:|\/))?/, ''); }
  addEventListener(type, f) { this.cep.addEventListener(type, f); }
  removeEventListener(type, f) { this.cep.removeEventListener(type, f); }
  dispatchEvent(e) { if (typeof e.data === 'object') e.data = JSON.stringify(e.data); this.cep.dispatchEvent(e); }
  closeExtension() { this.cep.closeExtension(); }
  registerKeyEventsInterest(keys) { return this.cep.registerKeyEventsInterest(keys); }
  openURLInDefaultBrowser(url) { return window.cep.util.openURLInDefaultBrowser(url); }
}
