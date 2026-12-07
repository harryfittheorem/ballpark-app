const {test} = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript');
const sandbox = require('node:module').createRequire(path.resolve(__dirname, '../../artifacts/mockup-sandbox/package.json'));
const React = sandbox('react'), {act, create} = sandbox('react-test-renderer');
function load(module, file) {
  const original = module.require.bind(module);
  module.require = id => {
    if (id === '@/app/owner/schedule/actions') return {};
    if (id === '@/components/crm/CRMAppointmentReschedule') return {__esModule:true, default:()=>null};
    if (id === 'react' || id.startsWith('react/')) return sandbox(id);
    return original(id.startsWith('@/') ? path.resolve(__dirname, '..', id.slice(2)) : id);
  };
  module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, target:ts.ScriptTarget.ES2022, esModuleInterop:true},
  }).outputText, file);
}
require.extensions['.ts'] = load;
require.extensions['.tsx'] = load;
const {AppointmentPanel} = require('../components/calendar/AppointmentPanel.tsx');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const base = {locationId:'location', snapshot:null, onClose(){}, onSaved(){}, onSnapshot(){},
  staff:[{id:'a',name:'Alex'},{id:'b',name:'Bailey'}], start:new Date('2030-01-01T12:00:00Z'),
  fixtures:{contacts:[],slots:[],types:[],capacityReady:true}};
test('switching appointment identity or refreshed status resets detail actions', async () => {
  let tree;
  const event = {id:'first',status:'completed',title:'First',start:'2030-01-01T12:00:00Z',
    end:'2030-01-01T13:00:00Z',calendarId:'calendar',calendarName:'Calendar',staff:'Alex'};
  const render = value => React.createElement(AppointmentPanel,{...base,mode:'detail',event:value,calendars:[]});
  const actions = () => tree.root.findAllByType('button').map(node=>node.children.join(' '));
  await act(async()=>{tree=create(render(event));});
  assert.equal(actions().includes('Showed'),false);
  await act(async()=>tree.update(render({...event,id:'second',title:'Second',status:'confirmed'})));
  assert.equal(actions().includes('Showed'),true);
  assert.equal(actions().includes('Cancel'),true);
  await act(async()=>tree.update(render({...event,id:'second',title:'Second',status:'no_show'})));
  assert.equal(actions().includes('Showed'),false);
  await act(async()=>tree.unmount());
});
test('lead creation discloses automatic assignment without a misleading staff selector', async () => {
  let tree;
  const render = kind=>React.createElement(AppointmentPanel,{...base,mode:'create',event:null,
    calendars:[{id:'calendar',name:'Calendar',slug:'calendar',kind,mode:'Shared pool',hosts:base.staff}]});
  await act(async()=>{tree=create(render('lead'));});
  assert.equal(tree.root.findAllByProps({'aria-label':'Staff'}).length,0);
  assert.match(JSON.stringify(tree.toJSON()),/automatically assigns available staff/);
  await act(async()=>tree.unmount());
  await act(async()=>{tree=create(render('member'));});
  assert.equal(tree.root.findAllByProps({'aria-label':'Staff'}).length,1);
  await act(async()=>tree.unmount());
});
