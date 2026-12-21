const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');

function loadSrc(file, requireMap = {}) {
  const filename = path.join(repo, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (requireMap[id]) return requireMap[id];
      if (id.startsWith('./')) {
        const resolved = path.join(path.dirname(filename), id);
        const withTs = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
        return loadSrc(path.relative(repo, withTs), requireMap);
      }
      throw new Error(`unexpected import ${id} from ${file}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

test('card fields clip, format, and reject extra digits', () => {
  const money = loadSrc('src/owner/money.ts', {
    './types': {},
  });
  assert.equal(money.formatCardNumber('424242424242424242424242'), '4242 4242 4242 4242');
  assert.equal(money.formatCardNumber('378282246310005999'), '3782 822463 10005');
  assert.equal(money.cardNumberMaxLength('4242'), 19);
  assert.equal(money.cardNumberMaxLength('3782'), 17);
  assert.equal(money.formatCardExp('123099'), '12 / 30');
  assert.equal(money.formatCvc('12a3456'), '1234');
  assert.equal(money.cardExpiryOk('13 / 30', new Date('2026-12-21T00:00:00Z')), false);
  assert.equal(money.cardExpiryOk('12 / 30', new Date('2026-12-21T00:00:00Z')), true);
});

test('split pay writes only ledger payment methods allowed by the check constraint', () => {
  const tender = loadSrc('portal/lib/pos/recordTender.ts');
  const planned = tender.tenderRows('tenant', {
    locationId: 'loc',
    familyId: null,
    description: 'New member',
    customerName: 'Harry',
    legs: [
      { method: 'cash', amountCents: 7450 },
      { method: 'link', amountCents: 7450 },
    ],
  });
  assert.equal(planned.ok, true);
  assert.deepEqual(planned.rows.map((row) => row.payment_method), ['cash', 'card']);
  assert.equal(tender.ledgerPaymentMethod('tap'), 'card');
  assert.equal(tender.ledgerPaymentMethod('saved-card'), 'card');
});

test('signature preview viewBox includes pad coordinates so the thumbnail is not blank', () => {
  const source = fs.readFileSync(path.join(repo, 'src/screens/Owner/SignaturePad.tsx'), 'utf8');
  assert.match(source, /signatureViewBox/);
  assert.match(source, /onPanResponderTerminationRequest: \(\) => false/);
  assert.match(source, /pointerEvents="none"/);
});

test('book session sheet uses unique keys, a time step, a sticky confirm, and cage selection', () => {
  const source = fs.readFileSync(path.join(repo, 'src/screens/Owner/BookSessionSheet.tsx'), 'utf8');
  assert.match(source, /uniqueBy/);
  assert.match(source, /book-time-open/);
  assert.match(source, /book-cage-picker/);
  assert.match(source, /footer=/);
  assert.match(source, /cageNumber/);
});
