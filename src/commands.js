import {z} from 'zod';
import {createEngine} from './engine.js';
import {computeDashboardStats} from './rules/calculations.js';
import {summarizePaymentChannels,paymentMethods} from './rules/paymentChannels.js';
import {waterBusinessDay} from './rules/waterAccounting.js';
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const text=z.string().trim().max(500);
const required=text.min(1);
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(x=>{const d=new Date(x);return Number.isFinite(+d)&&d.toISOString().slice(0,10)===x;});
const time=z.preprocess(v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v)?(v.length===16?v+':00':v)+'+05:00':v,z.iso.datetime({offset:true}));
const id=z.string().regex(/^[\w-]{1,80}$/);
const amount=z.number().finite().max(1e9).min(-1e9).refine(x=>Math.abs(x*100-Math.round(x*100))<0.0001);
const nonNegative=amount.refine(x=>x>=0);
const positive=amount.refine(x=>x>0);
const count=z.number().int().min(0).max(1e6);
const method=z.enum(paymentMethods);
const status=z.enum(['Pending','Assigned','In Progress','Delivered','Cancelled']);
const active=z.enum(['Active','Inactive']);
const customer=z.object({name:required,phone:required,altPhone:text.optional(),address:required,area:required,registrationDate:date,status:active.default('Active'),openingBalance:amount.default(0),notes:text.optional()});
const rider=z.object({name:required,phone:required,address:text.optional(),area:text.optional(),route:text.optional(),routeArea:text.optional(),joiningDate:date,status:active.default('Active'),notes:text.optional()});
const quantities={qty19:count.default(0),qty12:count.default(0),emptyReturn19:count.default(0),emptyReturn12:count.default(0)};
const delivery=z.object({customerId:id,riderId:id,date:z.union([date,time]),status:status.default('Pending'),...quantities,price19:nonNegative.optional(),price12:nonNegative.optional(),deliveryCharges:nonNegative.default(0),additionalCharges:nonNegative.default(0),notes:text.optional(),remarks:text.optional()});
const pickup=z.object({customerId:z.union([id,z.literal('__new__')]),newCustomerName:text.optional(),newCustomerPhone:text.optional(),...quantities,arrivedAt:time,handedOverAt:time,receivedAmount:nonNegative.default(0),directCost:nonNegative.default(0),method:method.optional(),costMethod:method.optional(),notes:text.optional()});
const payment=z.object({customerId:id,amount:positive,date,method,receivedBy:z.enum(['Admin','Rider']),receivedByRiderId:z.union([id,z.literal('')]).optional(),reference:z.string().regex(/^\d{4}$/).optional(),notes:text.optional()});
const expense=z.object({title:required,category:required,paymentMethod:method,amount:positive,date,receiptRef:text.optional(),description:text.optional(),notes:text.optional()});
const target=z.object({id});
const edit=s=>target.extend({data:s.partial()});
const movement=z.object({canSize:z.enum(['12L','19L']),type:z.enum(['Stock Added','Empty Added','Damaged','Missing','Recovered','Full Sent Out','Empty Returned','Assigned To Rider','Returned From Rider']),quantity:count.min(1),source:z.enum(['full','empty']).optional(),date:z.union([date,time]).optional(),reference:text.optional(),relatedName:text.optional(),notes:text.optional()});
const settings=z.object({companyName:required,logoText:text,phone:text,email:text,address:text,price19:nonNegative,price12:nonNegative,defaultDeliveryCharges:nonNegative,defaultAdditionalCharges:nonNegative,currency:z.literal('PKR'),currencySymbol:text,dateFormat:text,themeMode:z.enum(['light','dark']),notifications:z.object({lowStock:z.boolean().optional(),outstandingBalances:z.boolean().optional(),dailySummary:z.boolean().optional()})}).partial();
export const methods={addCustomer:customer,updateCustomer:edit(customer),deleteCustomer:target,addRider:rider,updateRider:edit(rider),deleteRider:target,addDelivery:delivery,updateDelivery:edit(delivery),updateDeliveryStatus:target.extend({status}),deleteDelivery:target,recordPickup:pickup,voidPickup:target.extend({reason:required,paymentReturned:z.boolean().default(false)}),addPayment:payment,updatePayment:edit(payment),deletePayment:target,recordRefund:z.object({customerId:id,amount:positive,method,notes:text.optional()}),addExpense:expense,updateExpense:edit(expense),deleteExpense:target,recordStockMovement:movement,updateSettings:settings,markAllNotificationsRead:z.object({})};
const collection={Customer:'customers',Rider:'riders',Delivery:'deliveries',Payment:'payments',Expense:'expenses'};
export function invoke(state,name,body){
 const payload=methods[name].parse(body);
 const engine=createEngine(state);
 const group=name.match(/^(?:update|delete)(Customer|Rider|Delivery|Payment|Expense)/)?.[1];
 const current=group&&state[collection[group]].find(x=>x.id===payload.id);
 if(group&&!current) fail(group+' not found.',404);
 let data=payload.data && current ? {...current,...payload.data} : payload;
 if(['addDelivery','updateDelivery','updateDeliveryStatus'].includes(name)){
   if(name==='updateDeliveryStatus') data={...current,status:payload.status};
   if(!state.customers.some(x=>x.id===data.customerId)) fail('Choose an existing customer.');
   if(!state.riders.some(x=>x.id===data.riderId)) fail('Choose an existing rider.');
   if(!data.qty12&&!data.qty19) fail('Enter at least one can.');
 }
 if(['addPayment','updatePayment'].includes(name)){
   if(!state.customers.some(x=>x.id===data.customerId)) fail('Choose an existing customer.');
   if(data.receivedBy==='Rider'&&!state.riders.some(x=>x.id===data.receivedByRiderId)) fail('Choose the rider who received this payment.');
   if(data.receivedBy==='Admin') data={...data,receivedByRiderId:''};
 }
 if(current&&group==='Payment'){
   if(current.kind||current.pickupId) fail('Refund and pickup entries are locked.',409);
   const affected=new Set([current.customerId,data.customerId]);
   if(state.payments.some(p=>affected.has(p.customerId)&&p.amount<0)||state.deliveries.some(d=>affected.has(d.customerId)&&d.creditApplied>0)) fail('This payment may affect a refund or an applied credit. It cannot be edited or removed.',409);
 }
 if(current&&group==='Expense'&&current.pickupId) fail('Pickup costs are locked.',409);
 let result;
 if(name==='updateDeliveryStatus') result=engine[name](payload.id,payload.status);
 else if(name==='voidPickup') result=engine[name](payload.id,payload.reason,payload.paymentReturned);
 else if(name.startsWith('update')&&group) result=engine[name](payload.id,data);
 else if(name.startsWith('delete')) result=engine[name](payload.id);
 else result=engine[name](data);
 if(result?.ok===false) fail(result.message,409);
 if(result===null) fail('Four-digit payment references exhausted.',409);
 return {ok:true,result:result??null};
}
export function expose(state){
 const {counters,...settings}=state.settings;
 return {...state,settings};
}
export function report(state,query){
 const range=z.object({start:date.optional(),end:date.optional()}).parse(query);
 if(range.start&&range.end&&range.start>range.end) fail('Start date must be before end date.');
 const included=x=>{const d=waterBusinessDay(x.date);return d&&(!range.start||d>=range.start)&&(!range.end||d<=range.end);};
 const data={...state,deliveries:state.deliveries.filter(included),payments:state.payments.filter(included),expenses:state.expenses.filter(included)};
 const summary=computeDashboardStats(data);
 const {outstanding,allTimeRevenue}=computeDashboardStats(state);
 return {...summary,outstanding,allTimeRevenue,paymentChannels:summarizePaymentChannels(data.payments,data.expenses)};
}

