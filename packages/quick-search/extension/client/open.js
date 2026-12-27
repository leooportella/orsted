(() => {
  const cs = new CSInterface();
  cs.dispatchEvent(new CSEvent('com.orsted.quicksearch.open', 'APPLICATION'));
  setTimeout(() => cs.closeExtension(), 60);
})();
