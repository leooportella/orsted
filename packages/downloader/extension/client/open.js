(() => {
  const cs = new CSInterface();
  cs.dispatchEvent(new CSEvent('com.orsted.downloader.open', 'APPLICATION'));
  setTimeout(() => cs.closeExtension(), 60);
})();
