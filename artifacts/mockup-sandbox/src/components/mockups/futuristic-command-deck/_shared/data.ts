export type Member = { id:number; name:string; age:string; parent:string; email:string; phone:string; program:string; plan:string; status:string; score:number; risk:string; last:string; next:string; mrr:number; lifetime:number; joined:string; card:string };
export const members:Member[] = [
  {id:1,name:'Jake Martinez',age:'12U',parent:'Carlos Martinez',email:'carlos@example.com',phone:'(312) 555-0101',program:'Unlimited Monthly',plan:'eft',status:'active',score:92,risk:'low',last:'2d ago',next:'Jun 1',mrr:280,lifetime:3920,joined:'Jan 2025',card:'Visa ····4242'},
  {id:2,name:'Tyler Johnson',age:'14U',parent:'Brad Johnson',email:'brad@example.com',phone:'(312) 555-0102',program:'Team Training',plan:'eft',status:'active',score:60,risk:'high',last:'23d ago',next:'Jun 5',mrr:450,lifetime:5480,joined:'Mar 2024',card:'Mastercard ····5555'},
  {id:3,name:'Marcus Williams',age:'10U',parent:'Darius Williams',email:'darius@example.com',phone:'(312) 555-0103',program:'Unlimited Monthly',plan:'eft',status:'active',score:41,risk:'high',last:'28d ago',next:'Overdue',mrr:280,lifetime:1680,joined:'Sep 2024',card:'No card on file'},
  {id:4,name:'Ryan Chen',age:'11U',parent:'David Chen',email:'david@example.com',phone:'(312) 555-0104',program:'8-Pack Lessons',plan:'otc',status:'active',score:85,risk:'low',last:'5d ago',next:'—',mrr:0,lifetime:1280,joined:'Feb 2025',card:'OTC — no autopay'},
  {id:5,name:'Ethan Brooks',age:'13U',parent:'Kevin Brooks',email:'kevin@example.com',phone:'(312) 555-0105',program:'Cage Rental Monthly',plan:'eft',status:'active',score:63,risk:'medium',last:'16d ago',next:'Jun 3',mrr:120,lifetime:960,joined:'Jul 2024',card:'Mastercard ····4444'},
  {id:6,name:'Noah Patel',age:'11U',parent:'Raj Patel',email:'raj@example.com',phone:'(312) 555-0106',program:'Unlimited Monthly',plan:'eft',status:'active',score:55,risk:'medium',last:'15d ago',next:'Jun 8',mrr:280,lifetime:2240,joined:'Jun 2024',card:'Visa ····1234'},
  {id:7,name:'Logan Scott',age:'9U',parent:'James Scott',email:'james@example.com',phone:'',program:'4-Pack Lessons',plan:'otc',status:'active',score:78,risk:'low',last:'4d ago',next:'—',mrr:0,lifetime:720,joined:'Mar 2025',card:'OTC — no autopay'},
  {id:8,name:'Aiden Torres',age:'12U',parent:'Maria Torres',email:'maria@example.com',phone:'(312) 555-0108',program:'Team Training',plan:'eft',status:'active',score:88,risk:'low',last:'1d ago',next:'Jun 2',mrr:450,lifetime:4050,joined:'Apr 2024',card:'Amex ····9876'},
  {id:9,name:'Caleb Nguyen',age:'13U',parent:'Linh Nguyen',email:'linh@example.com',phone:'(312) 555-0109',program:'Unlimited Monthly',plan:'eft',status:'active',score:95,risk:'low',last:'Today',next:'Jun 10',mrr:280,lifetime:5040,joined:'Nov 2023',card:'Visa ····3333'},
  {id:10,name:'Jaxon Rivera',age:'10U',parent:'Sofia Rivera',email:'sofia@example.com',phone:'(312) 555-0110',program:'Cage Rental Monthly',plan:'eft',status:'active',score:70,risk:'low',last:'7d ago',next:'Jun 6',mrr:120,lifetime:1080,joined:'Aug 2024',card:'Mastercard ····7777'},
  {id:11,name:'Owen Murphy',age:'15U',parent:'Patrick Murphy',email:'patrick@example.com',phone:'(312) 555-0111',program:'Team Training',plan:'eft',status:'paused',score:30,risk:'high',last:'35d ago',next:'—',mrr:0,lifetime:2250,joined:'May 2024',card:'No card on file'},
  {id:12,name:'Liam Perez',age:'11U',parent:'Ana Perez',email:'ana@example.com',phone:'',program:'8-Pack Lessons',plan:'otc',status:'active',score:82,risk:'low',last:'3d ago',next:'—',mrr:0,lifetime:960,joined:'Jan 2025',card:'OTC — no autopay'},
  {id:13,name:'Zane Harris',age:'14U',parent:'Terry Harris',email:'terry@example.com',phone:'(312) 555-0113',program:'Unlimited Monthly',plan:'eft',status:'active',score:77,risk:'low',last:'6d ago',next:'Jun 12',mrr:280,lifetime:3360,joined:'Feb 2024',card:'Visa ····2222'},
  {id:14,name:'Carter Simmons',age:'12U',parent:'Gina Simmons',email:'gina@example.com',phone:'',program:'4-Pack Lessons',plan:'otc',status:'cancelled',score:0,risk:'high',last:'52d ago',next:'—',mrr:0,lifetime:540,joined:'Oct 2024',card:'OTC — no autopay'},
  {id:15,name:'Hunter Davis',age:'13U',parent:'Todd Davis',email:'todd@example.com',phone:'(312) 555-0115',program:'Cage Rental Monthly',plan:'eft',status:'active',score:68,risk:'low',last:'9d ago',next:'Jun 4',mrr:120,lifetime:1320,joined:'Sep 2024',card:'Discover ····6868'},
];
export const revenue = [
  ['Nov',52000,10000],['Dec',53000,11000],['Jan',54000,12000],['Feb',57000,14000],['Mar',55000,14000],['Apr',57000,15000],
  ['May',58000,16000],['Jun',55000,16000],['Jul',57000,16000],['Aug',60000,16000],['Sep',58000,16000],['Oct',63000,17400],
] as const;
export const navigation = [
  {section:'Home',items:['Dashboard','Today','Network Overview']},
  {section:'Members',items:['Member Directory','Memberships & Billing','Payment Follow-up','Expiring Packs','Low-balance Packs','Retention Follow-up','Missing in Action','Cancellations','Session Packs','Appointments','Evaluations Due','Membership Plans']},
  {section:'Leads',items:['Overview','Conversations','Contacts','Pipeline']},
  {section:'Marketing',items:['Overview','Ads Manager','Campaign Calendar','Resources']},
  {section:'Reports',items:['Revenue Reports','Coach Hours','Retention','Churn Analysis','Engagement','Lead Conversion','Marketing Performance']},
  {section:'Operations',items:['Session Schedule','Check-In','Coaches','Training Playbook']},
  {section:'Settings',items:['Promo Codes','Payments & Payouts','Points & Rewards setup','Workflows','Journey builder','Tags & audiences','Recovery','Rollout','General']},
];
export const money = (n:number) => '$'+n.toLocaleString('en-US');
export const initials = (name:string) => name.split(' ').map(s=>s[0]).join('');
