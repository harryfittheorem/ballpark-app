const {test} = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript');
const sandbox = require('node:module').createRequire(path.resolve(__dirname, '../../artifacts/mockup-sandbox/package.json'));
const React = sandbox('react'), {act, create} = sandbox('react-test-renderer');
const attended = [];
const restored = [];
const checkIn = {
  fetchCheckInInstructors: async () => [{id:'coach', first_name:'Casey', last_name:'Lee'}],
  checkInBookingAction: async (...args) => { attended.push(args); return {ok:true}; },
  markNoShowAction: async () => ({ok:true}),
  undoCheckInAction: async () => ({ok:true}),
  undoNoShowAction: async (...args) => { restored.push(args); return {ok:true}; },
};
function load(module, file) {
  const original = module.require.bind(module);
  module.require = id => {
    if (id === '@/app/owner/schedule/actions') return {};
    if (id === '@/app/admin/check-in/actions') return checkIn;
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
  assert.equal(actions().includes('Check In'),false);
  await act(async()=>tree.update(render({...event,id:'second',title:'Second',status:'confirmed'})));
  assert.equal(actions().includes('Check In'),true);
  assert.equal(actions().includes('Cancel'),true);
  await act(async()=>tree.update(render({...event,id:'second',title:'Second',status:'no_show'})));
  assert.equal(actions().includes('Check In'),false);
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
const member = (startsInHours, extra) => {
  const at = new Date(Date.now() + startsInHours * 3_600_000).toISOString();
  return {id:'booking', bookingId:'booking', leadAppointmentId:null, status:'confirmed', title:'Kid', start:at, startsAt:at,
    endsAt:at, calendarId:'member', calendarName:'Member sessions', staff:'', coachId:'a', sessionTypeCategory:'private', ...extra};
};
const detail = async event => {
  let tree;
  await act(async()=>{tree=create(React.createElement(AppointmentPanel,{...base,mode:'detail',event,calendars:[]}));});
  const button = label => tree.root.findAllByType('button').find(node=>node.children.join('')===label);
  return {tree, button, text:()=>JSON.stringify(tree.toJSON())};
};
test('Check In waits for the 24 hour check-in window', async () => {
  const far = await detail(member(48));
  assert.equal(far.button('Check In'), undefined);
  assert.ok(far.button('No-show'));
  assert.match(far.text(), /Check-in opens/);
  const near = await detail(member(23));
  assert.ok(near.button('Check In'));
  await act(async()=>{far.tree.unmount(); near.tree.unmount();});
});
test('a lead records Check In and No-show only from the start time', async () => {
  const lead = await detail(member(2, {leadAppointmentId:'lead', bookingId:null, coachId:null}));
  assert.equal(lead.button('Check In'), undefined);
  assert.equal(lead.button('No-show'), undefined);
  assert.ok(lead.button('Cancel'));
  await act(async()=>lead.tree.unmount());
});
test('an unassigned youth lesson asks who taught it, then removes the outcome buttons', async () => {
  const panel = await detail(member(1, {coachId:null}));
  assert.equal(panel.button('Check In').props.disabled, true);
  const select = panel.tree.root.findByProps({'aria-label':'Who taught this lesson?'});
  await act(async()=>select.props.onChange({target:{value:'coach'}}));
  await act(async()=>panel.button('Check In').props.onClick());
  assert.deepEqual(attended.at(-1), ['booking', 'coach']);
  for (const label of ['Check In', 'No-show', 'Cancel']) assert.equal(panel.button(label), undefined);
  await act(async()=>panel.tree.unmount());
});
test('a completed member booking reads Checked in while a lead keeps Showed', async () => {
  const booked = await detail(member(-1, {status:'completed'}));
  assert.match(booked.text(), /Checked in/);
  for (const extra of [{leadAppointmentId:'lead', bookingId:null}, {isLead:true}]) {
    const lead = await detail(member(-1, {status:'completed', ...extra}));
    assert.match(lead.text(), /Showed/);
    assert.doesNotMatch(lead.text(), /Checked in/);
    await act(async()=>lead.tree.unmount());
  }
  await act(async()=>booked.tree.unmount());
});
test('a member no-show can be undone the same day, and a lead or an old one cannot', async () => {
  const panel = await detail(member(1, {status:'no_show'}));
  await act(async()=>panel.button('Undo no-show').props.onClick());
  assert.deepEqual(restored.at(-1), ['booking']);
  assert.ok(panel.button('Check In'));
  const lead = await detail(member(1, {status:'no_show', leadAppointmentId:'lead'}));
  assert.equal(lead.button('Undo no-show'), undefined);
  const old = await detail(member(-72, {status:'no_show'}));
  assert.equal(old.button('Undo no-show'), undefined);
  await act(async()=>{panel.tree.unmount(); lead.tree.unmount(); old.tree.unmount();});
});
test('cancelling a member booking asks who cancelled, and the gym choice is sent', async () => {
  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, init) => { sent.push([url, JSON.parse(init.body)]); return { ok: true, json: async () => ({ ok: true, credit_restored: true }) }; };
  try {
    const panel = await detail(member(1));
    await act(async()=>panel.button('Cancel').props.onClick());
    assert.equal(sent.length, 0);
    await act(async()=>panel.button('Gym cancelled').props.onClick());
    assert.deepEqual(sent, [['/api/bookings/cancel', { booking_id: 'booking', cancelled_by: 'gym' }]]);
    await act(async()=>panel.tree.unmount());
  } finally { global.fetch = realFetch; }
});
