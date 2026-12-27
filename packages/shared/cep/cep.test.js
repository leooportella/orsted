const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');

const load = cep => {
  const box = { window: { __adobe_cep__: cep } };
  return vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'cep.js'), 'utf8') + ';({ CSInterface, CSEvent, SystemPath })', box);
};

test('paths on both systems', () => {
  const at = p => new (load({ getSystemPath: () => p }).CSInterface)().getSystemPath('extension');
  assert.equal(at('file:///Users/jo%C3%A3o/Library/a%20b/%E6%97%A5'), '/Users/joão/Library/a b/日');
  assert.equal(at('file:///C:/Users/Jos%C3%A9%20%231/x'), 'C:/Users/José #1/x');
  assert.equal(at('/Applications/Adobe%20Premiere%20Pro%202026'), '/Applications/Adobe Premiere Pro 2026');
  assert.equal(at('C:/Program%20Files/Adobe'), 'C:/Program Files/Adobe');
  assert.equal(at(''), '');
});

test('events carry text', () => {
  let sent;
  const { CSInterface, CSEvent } = load({ dispatchEvent: e => { sent = e; } }), e = new CSEvent('com.orsted.x', 'APPLICATION');
  e.data = { a: 1 };
  new CSInterface().dispatchEvent(e);
  assert.equal(sent.type, 'com.orsted.x');
  assert.equal(sent.scope, 'APPLICATION');
  assert.equal(sent.data, '{"a":1}');
});

test('scripts always get a callback', () => {
  let f;
  new (load({ evalScript: (c, g) => { f = g; } }).CSInterface)().evalScript('1');
  assert.equal(typeof f, 'function');
});
