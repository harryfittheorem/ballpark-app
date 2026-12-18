import { PRODUCT_CATEGORIES } from '@/lib/pos/calculations';
import { ToolInputError } from '@/lib/assistant/toolKit';

export const productCategories = PRODUCT_CATEGORIES;
const str = {type:'string'}, num = {type:'integer'}, flag = {type:'boolean'};
const strings = {type:'array', items:str};
const choice = (...values:string[]) => ({type:'string', enum:values});
const fields = (description:string, properties:Record<string,unknown>, required:string[] = []) =>
  ({type:'object', description, properties, required, minProperties:1});
const recipients = {description:'Staff email address or array of addresses.', anyOf:[str,strings]};
const person = {adult_name:str, athlete_name:str, age:num, email:str, phone:str};
const slot = {slug:str, starts_at:{...str,description:'ISO timestamp from the selected calendar slot.'}, ...person};
export const leadBooking = fields('Book an available assessment slot. Include athlete name and age for youth programs.',
  {kind:choice('book'), ...slot}, ['slug','starts_at','adult_name','phone','email']);
export const testSend = {
  ...fields('Email: test_emails, subject and text or body_html. SMS: phone and text.', {
    test_emails:recipients, to:recipients, subject:str, body:str, text:str, html:str, body_html:str,
    phone:str, country_code:str, from_name:str, from_email:str, preheader:str, cc:str, bcc:str, utm_tracking:flag,
    sample_contact:fields('Sample merge values',{name:str,email:str,phone:str}),
  }),
  anyOf:[{required:['subject'], allOf:[{anyOf:[{required:['test_emails']},{required:['to']}]},
    {anyOf:['text','body','html','body_html'].map(key=>({required:[key]}))}]},
    {required:['phone'],anyOf:[{required:['text']},{required:['body']}]}],
};
export function testPayload(channel:unknown, f:Record<string,unknown>) {
  const text = f.text ?? f.body;
  if (channel === 'sms') return {...f, phone:f.phone ?? f.to, text};
  const to = f.test_emails ?? f.to;
  if (!(typeof to === 'string' || (Array.isArray(to) && to.every(t=>typeof t==='string')))) throw new ToolInputError('Provide test_emails.');
  return {...f, test_emails:Array.isArray(to)?to.join(', '):to, text, body_html:f.body_html ?? f.html};
}
export const commands:Record<string,string[]> = {
  contacts:['add_tag','remove_tag','tag_update','tag_define','contact_create','list_save','list_delete','filter_preview'],
  'custom-data':['definition_save','folder_save','value_save','preview'],
  'contact-workspace':['profile_save','conversation_start','recipient_review'],
  pipelines:['pipeline_save','stage_save','archive_preview','archive_apply','opportunity_save','opportunity_move'],
  calendars:['save','book','cancel','reschedule','outcome','booking_outcome','cancel_booking','save_appointment_note'],
  forms:['save_form','set_status','duplicate_form','delete_form'],
};
const target = fields('Scoped contact and optional athlete.',{contact_id:str,athlete_id:str},['contact_id']);
const profile = {name:str,email:str,phone:str,timezone:str,note:str,owner:str,source:str};
export const commandSchema = {
  ...fields('Use the exact contact_id from crm_area. For add_tag/remove_tag supply tag_id or unique existing tag_name.', {
    kind:choice(...Object.values(commands).flat()), ...slot,...profile, contact_id:str, athlete_id:str, tag_id:str, tag_name:str,
    entity:choice('adult','family','athlete','pipeline','stage'), operation:choice('add','remove'), targets:{type:'array',items:target},
    id:str,version:num,revision:num,thread_id:str,booking_id:str,calendar_id:str,opportunity_id:str,pipeline_id:str,stage_id:str,
    form_id:str,definition_id:str,folder_id:str,reason:str,status:str,sort_order:num,color:str,description:str,
    position:num,destination_stage_id:str,preview_key:str,kid_id:str,owner_id:str,new_contact:fields('New opportunity contact',profile,['name']),
    program:str,expected_close:str,next_action:str,due_at:str,loss_reason:str,subject_id:str,
    data:fields('Profile or custom definition',{...profile,key:str,label:str,scope:choice('contact','opportunity','location'),type:str,folder_id:str,order:num,archived:flag,
      options:{type:'array',items:fields('Choice',{id:str,label:str})}}),filters:fields('Smart List filters',{query:str,segment:str,owner:str,source:str,stage:str,plan:str,sort:str}),
    calendar:fields('Calendar settings',{id:str,name:str,slug:str,timezone:str,duration_minutes:num,active:flag}),
    headline:str,subheadline:str,submit_label:str,template_key:str,
    fields:{type:'array',items:fields('Form field',{id:str,kind:choice('standard','custom'),target_key:str,custom_definition_id:str,label:str,placeholder:str,type:str,required:flag,half_width:flag,enabled:flag,order:num})},
    styling:fields('Appearance',{surface:str,show_powered_by:flag}),post_submit:fields('After submission',{mode:str,calendar_slug:str,thank_you_title:str,thank_you_message:str,redirect_url:str}),
    routing:fields('Intake routing',{pipeline_id:str,stage_id:str,tag_names:strings,owner_id:str,workflow_id:str,source_label:str,program_default:str}),
    value:{description:'Custom value matching its definition.',anyOf:[str,num,flag,strings]},
  },['kind']),
  allOf:[{if:{properties:{kind:choice('add_tag','remove_tag')}},then:{required:['contact_id'],oneOf:[{required:['tag_id']},{required:['tag_name']}]}},
    {if:{properties:{kind:choice('contact_create')}},then:{required:['name','phone']}},
    {if:{properties:{kind:choice('opportunity_move')}},then:{required:['id','stage_id','version']}},
    {if:{properties:{kind:choice('tag_update')}},then:{required:['tag_id','operation','targets']}},
    {if:{properties:{kind:choice('profile_save','conversation_start','recipient_review')}},then:{required:['contact_id']}},
    {if:{properties:{kind:choice('save')}},then:{required:['calendar']}},
    {if:{properties:{kind:choice('list_delete','delete_form','duplicate_form','cancel')}},then:{required:['id']}},
    {if:{properties:{kind:choice('tag_define')}},then:{required:['name','entity']}}],
};
export const actions:Record<string,string[]> = {
  reviews:['connect','disconnect','accounts','locations','select','sync','preview','reply','reconcile','accept_provider'],
  'reviews/requests':['save_settings','send_request'], 'workflow-folders':['create','rename','clear','delete','assign'],
  'calendar-connections':['start_oauth','toggle_google_meet','update_settings','sync_now','disconnect','connect_icloud','connect_calendly_token'],
  connections:['authorize','configure','health','disconnect','bind'],
  'meta-lead-ads':['connect_oauth','connect_system_user','connect_token','connect_preview','select_page','subscribe_webhook','unsubscribe_webhook','refresh_forms','save_form','send_test_lead','replay_webhook','disconnect'],
  gmail:['connect','sync','reply','reconcile','disconnect','revoke'],
};
const policy = fields('Local contact window and daily cap.',{start_hour:num,end_hour:num,daily_cap:num},['start_hour','end_hour','daily_cap']);
export const actionSchema = fields('Use the current revision from crm_area. Use the portal for entering provider credentials.',{
  action:choice(...new Set(Object.values(actions).flat())),revision:num, name:str, folder_id:{type:['string','null']},workflow_ids:strings,
  kind:str,confirm_ownership:flag,confirm_routing:flag,confirm_registration:flag,confirm_dedicated:flag,confirm_staff_only:flag,
  review_id:str,review_url:str,account:str,location:str,comment:str,baseline:str,operation_id:str,page_token:str,refresh:flag,
  confirm_authority:flag,confirm_disconnect:flag,confirm_mapping:flag,confirm_public:flag,confirm_send:flag,confirm_consent:flag,
  sms_template:str,email_template:str,email_subject:str,thread_id:str,thread_revision:num,channel:choice('email','sms'),text:str,subject:str,destination:str,contact_name:str,
  provider:str,enabled:flag,linked_calendar_id:str,linked_calendar_name:str,conflict_calendar_ids:strings,sync_mode:str,auto_create_meeting_link:flag,
  number_sid:str,operator_id:str,staff_handset:str,policy, message_id:str,attempt_id:str,mailbox_email:str,form_id:str,page_id:str,log_id:str,active:flag,
  field_mappings:{type:'array',items:fields('Facebook field',{fb_key:str,fb_label:str,target_kind:choice('standard','custom','ignore'),target_key:str,custom_definition_id:str,confidence:str})},routing:fields('Lead routing',{pipeline_id:str,stage_id:str,owner:str}),
},['action']);
const channelChanges = ['enable','test','activate','resume','pause','off'];
export const messagingActions = [...channelChanges,'email_consent','poll','reconcile'];
export const messaging = fields('Channel settings. Use current revision; never assume provider approvals. Test needs recipients and policy.',{
  action:choice(...messagingActions),revision:num,number_sid:str,policy,
  thread_id:str,email:str,reason:str,attempt_id:{...str,description:'Existing attempt UUID for reconciliation; never resend.'},
  recipients:{type:'array', minItems:1,maxItems:3,items:fields('Staff test recipient',{name:str,endpoint:str,timezone:str},['name','endpoint','timezone'])},
  confirm_enable:flag,confirm_live:flag,confirm_consent:flag,confirm_charges:flag,confirm_restrictions:flag,confirm_dedicated:flag,confirm_sms_callback:flag,
},['action']);
export const product = fields('Purchasable needs dollar_price_cents. Redeemable needs points_cost. Null stock means untracked.',{
  name:str,sku:str,description:str,category:choice(...PRODUCT_CATEGORIES),image_url:str,dollar_price_cents:num,points_cost:num,
  inventory_count:{type:['integer','null']},is_active:flag,is_purchasable:flag,is_redeemable:flag,
});
export const newProduct = {...product, required:['name'],anyOf:['is_redeemable','is_purchasable'].map(key=>({properties:{[key]:{const:true}},required:[key,key==='is_redeemable'?'points_cost':'dollar_price_cents']}))};
export const promo = fields('Percent (1–100) or fixed cents. Optional expiration is ISO time.',{
  code:str,discount_type:choice('percent','fixed'),discount_value:num,max_redemptions:num,expires_at:str,applicable_plan_names:strings,
},['code','discount_type','discount_value']);
export const togglePromo = fields('Only activation can be changed.',{is_active:flag},['is_active']);

Object.assign(actionSchema, {allOf:[
  {if:{properties:{action:choice('create','rename')}},then:{required:['name']}},
  {if:{properties:{action:choice('rename','clear','delete','assign')}},then:{required:['folder_id']}},
  {if:{properties:{action:choice('assign')}},then:{required:['workflow_ids']}},
  {if:{properties:{action:choice('send_request')}},then:{required:['thread_id','channel','text','confirm_send']}},
  {if:{properties:{action:choice('toggle_google_meet')}},then:{required:['enabled']}},
  {if:{properties:{action:choice('start_oauth','sync_now','update_settings')}},then:{required:['provider']}},
]});
Object.assign(messaging, {allOf:[
  {if:{properties:{action:choice(...channelChanges)}},then:{required:['revision']}},
  {if:{properties:{action:choice('email_consent')}},then:{required:['thread_id','email','confirm_consent','reason']}},
  {if:{properties:{action:choice('reconcile')}},then:{required:['attempt_id']}},
  {if:{properties:{action:choice('test')}},then:{required:['recipients','policy']}},
  {if:{properties:{action:choice('enable')}},then:{required:['confirm_live','confirm_enable','confirm_charges','confirm_consent','confirm_restrictions']}},
]});
