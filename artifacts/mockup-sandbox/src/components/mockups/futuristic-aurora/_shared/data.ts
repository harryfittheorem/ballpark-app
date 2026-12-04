export type Member = {name:string;age:string;parent:string;email:string;phone:string;program:string;plan:string;status:string;score:number;risk:string;last:string;next:string;mrr:number;lifetime:number;joined:string;card:string};
const rows: [string,string,string,string,string,string,number,string,string,string,number,number,string,string][] = [
 ['Jake Martinez','12U','Carlos Martinez','Unlimited Monthly','eft','active',92,'low','2d ago','Jun 1',280,3920,'Jan 2025','Visa ···· 4242'],
 ['Tyler Johnson','14U','Brad Johnson','Team Training','eft','active',60,'high','23d ago','Jun 5',450,5480,'Mar 2024','Mastercard ···· 5555'],
 ['Marcus Williams','10U','Darius Williams','Unlimited Monthly','eft','active',41,'high','28d ago','Overdue',280,1680,'Sep 2024','No card on file'],
 ['Ryan Chen','11U','David Chen','8-Pack Lessons','otc','active',85,'low','5d ago','—',0,1280,'Feb 2025','No autopay'],
 ['Ethan Brooks','13U','Kevin Brooks','Cage Rental Monthly','eft','active',63,'medium','16d ago','Jun 3',120,960,'Jul 2024','Mastercard ···· 4444'],
 ['Noah Patel','11U','Raj Patel','Unlimited Monthly','eft','active',55,'medium','15d ago','Jun 8',280,2240,'Jun 2024','Visa ···· 1234'],
 ['Logan Scott','9U','James Scott','4-Pack Lessons','otc','active',78,'low','4d ago','—',0,720,'Mar 2025','No autopay'],
 ['Aiden Torres','12U','Maria Torres','Team Training','eft','active',88,'low','1d ago','Jun 2',450,4050,'Apr 2024','Amex ···· 9876'],
 ['Caleb Nguyen','13U','Linh Nguyen','Unlimited Monthly','eft','active',95,'low','Today','Jun 10',280,5040,'Nov 2023','Visa ···· 3333'],
 ['Jaxon Rivera','10U','Sofia Rivera','Cage Rental Monthly','eft','active',70,'low','7d ago','Jun 6',120,1080,'Aug 2024','Mastercard ···· 7777'],
 ['Owen Murphy','15U','Patrick Murphy','Team Training','eft','paused',30,'high','35d ago','—',0,2250,'May 2024','No card on file'],
 ['Liam Perez','11U','Ana Perez','8-Pack Lessons','otc','active',82,'low','3d ago','—',0,960,'Jan 2025','No autopay'],
 ['Zane Harris','14U','Terry Harris','Unlimited Monthly','eft','active',77,'low','6d ago','Jun 12',280,3360,'Feb 2024','Visa ···· 2222'],
 ['Carter Simmons','12U','Gina Simmons','4-Pack Lessons','otc','cancelled',0,'high','52d ago','—',0,540,'Oct 2024','No autopay'],
 ['Hunter Davis','13U','Todd Davis','Cage Rental Monthly','eft','active',68,'low','9d ago','Jun 4',120,1320,'Sep 2024','Discover ···· 6868'],
];
export const members:Member[]=rows.map((r,i)=>({name:r[0],age:r[1],parent:r[2],email:`${r[2].split(' ')[0].toLowerCase()}@example.com`,phone:[6,11,13].includes(i)?'':`(312) 555-${String(101+i).padStart(4,'0')}`,program:r[3],plan:r[4],status:r[5],score:r[6],risk:r[7],last:r[8],next:r[9],mrr:r[10],lifetime:r[11],joined:r[12],card:r[13]}));
export const programs=['Unlimited Monthly','Team Training','Cage Rental Monthly','8-Pack Lessons','4-Pack Lessons'];
export const revenue=[['Nov',52000,10000],['Dec',53000,11000],['Jan',54000,12000],['Feb',57000,14000],['Mar',55000,14000],['Apr',57000,15000],['May',58000,16000],['Jun',55000,16000],['Jul',57000,16000],['Aug',60000,16000],['Sep',58000,16000],['Oct',63000,17400]] as const;
export const navigation=[
 {section:'Home',pages:['Dashboard','Today','Network Overview']},
 {section:'Members',pages:['Member Directory','Memberships & Billing','Payment Follow-up','Expiring Packs','Low-balance Packs','Retention Follow-up','Missing in Action','Cancellations','Session Packs','Appointments','Evaluations Due','Membership Plans']},
 {section:'Leads',pages:['Overview','Conversations','Contacts','Pipeline']},
 {section:'Marketing',pages:['Overview','Ads Manager','Campaign Calendar','Resources']},
 {section:'Reports',pages:['Revenue Reports','Coach Hours','Retention','Churn Analysis','Engagement','Lead Conversion','Marketing Performance']},
 {section:'Operations',pages:['Session Schedule','Check-In','Coaches','Training Playbook']},
 {section:'Settings',pages:['Promo Codes','Payments & Payouts','Points & Rewards setup','Workflows','Journey builder','Tags & audiences','Recovery','Rollout','General']},
];
export const initials=(name:string)=>name.split(' ').map(n=>n[0]).join('');
export const money=(n:number)=>`$${n.toLocaleString('en-US')}`;
