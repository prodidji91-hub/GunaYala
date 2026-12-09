import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validatePrivateCustomInquiry, buildPrivateCustomBookingRequestPayload, buildPrivateCustomWhatsappText } from '../src/utils/privateCustomBooking';
import { generateCustomerAcknowledgementEmail, generatePetraNotificationEmail } from '../src/templates/emailTemplates';
import { getPackagesByParentCategory } from '../src/data/packageRoutes';

const base = {
  charterType: 'catamaran' as const, catamaranSubtype: 'overnight' as const,
  fullName: 'Release Test', email: 'release@example.com', countryCode: '+507', phone: '6000-0000',
  targetDate: '', adults: 2, children: 2, childAges: [6, 9], termsAccepted: true,
  customerLanguage: 'en' as const, todayISO: '2026-12-07',
};
const draft = {
  idempotencyKey: 'release-test', charterType: base.charterType, catamaranSubtype: base.catamaranSubtype,
  customerName: base.fullName, customerEmail: base.email, countryCode: base.countryCode,
  customerPhone: base.phone, targetDate: '', adults: 2, children: 2, childAges: [6, 9],
  interests: ['navigating'], message: '', termsAccepted: true, customerLanguage: 'en' as const,
};
const cases: [string, () => void][] = [
  ['Exact overnight rejects past arrival', () => assert.equal(validatePrivateCustomInquiry({...base,datePreference:'exact',arrivalDate:'2026-12-01',departureDate:'2026-12-03'}).valid,false)],
  ['Exact overnight rejects same-day departure', () => assert.equal(validatePrivateCustomInquiry({...base,datePreference:'exact',arrivalDate:'2027-02-20',departureDate:'2027-02-20'}).valid,false)],
  ['Exact overnight accepts valid dates', () => assert.equal(validatePrivateCustomInquiry({...base,datePreference:'exact',arrivalDate:'2027-02-20',departureDate:'2027-02-23'}).valid,true)],
  ['Flexible overnight accepts blank dates', () => assert.equal(validatePrivateCustomInquiry({...base,datePreference:'flexible'}).valid,true)],
  ['Flexible overnight rejects incomplete range', () => assert.equal(validatePrivateCustomInquiry({...base,datePreference:'flexible',arrivalDate:'2027-02-20'}).valid,false)],
  ['Day charter requires exact date', () => assert.equal(validatePrivateCustomInquiry({...base,catamaranSubtype:'day-charter',datePreference:'exact'}).valid,false)],
  ['Day charter accepts real date', () => assert.equal(validatePrivateCustomInquiry({...base,catamaranSubtype:'day-charter',datePreference:'exact',targetDate:'2027-02-20'}).valid,true)],
  ['Other private inquiry rejects impossible date', () => assert.equal(validatePrivateCustomInquiry({...base,charterType:'private-day',targetDate:'2027-02-30'}).valid,false)],
  ['Country code is mandatory', () => assert.equal(validatePrivateCustomInquiry({...base,datePreference:'undecided',countryCode:''}).valid,false)],
  ['Undecided submits blank calendar fields, retains metadata and ignores stale dates', () => {const p=buildPrivateCustomBookingRequestPayload({...draft,datePreference:'undecided',arrivalDate:'2027-02-20',departureDate:'2027-02-23'}); assert.equal(p.targetDate,'');assert.equal(p.departureDate,'');assert.match(p.specialNotes,/Date Preference: undecided/);assert.match(p.nights,/pending confirmation/);}],
  ['Day charter preserves selected date and one-day duration', () => {const p=buildPrivateCustomBookingRequestPayload({...draft,catamaranSubtype:'day-charter',datePreference:'exact',targetDate:'2027-02-20',arrivalDate:'2027-01-01',departureDate:'2027-01-03'});assert.equal(p.targetDate,'2027-02-20');assert.equal(p.departureDate,'');assert.equal(p.nights,'1 day');assert.equal(p.adults+p.children,4);assert.equal(p.customerPhone,'+507 6000-0000');}],
  ['Overnight preserves dates and duration', () => {const p=buildPrivateCustomBookingRequestPayload({...draft,datePreference:'exact',arrivalDate:'2027-02-20',departureDate:'2027-02-23'});assert.equal(p.targetDate,'2027-02-20');assert.equal(p.departureDate,'2027-02-23');assert.equal(p.nights,'3');}],
  ['Confirmation does not count submitter twice and both payload paths retain day date', () => {const src=fs.readFileSync('src/components/planner/PrivateCustomFlow.tsx','utf8');assert.ok(src.includes('const totalGuestsIncludingSubmitter = adults + children;'));assert.ok(!src.includes("'Children'} + 1)"));assert.equal(src.split("targetDate: charterType === 'catamaran' && catamaranSubtype === 'overnight' ? arrivalDate : targetDates,").length-1,2);}],
  ['WhatsApp contains selected day and actual total', () => {const text=decodeURIComponent(buildPrivateCustomWhatsappText({...draft,catamaranSubtype:'day-charter',datePreference:'exact',targetDate:'2027-02-20'}));assert.match(text,/2027-02-20/);assert.match(text,/Total guests: 4/i);}],
  ['Actual email templates render day and overnight details offline', () => {for(const lang of ['en','es'] as const){for(const subtype of ['day-charter','overnight'] as const){const p=buildPrivateCustomBookingRequestPayload({...draft,customerLanguage:lang,catamaranSubtype:subtype,datePreference:'exact',targetDate:'2027-02-20',arrivalDate:'2027-02-20',departureDate:'2027-02-23'});const data={...p,bookingReference:'GNY-TEST',submittedAt:'2026-12-07T12:00:00Z'};for(const render of [generateCustomerAcknowledgementEmail,generatePetraNotificationEmail]){const email=render(data);assert.ok(email.html.includes('2027-02-20'));assert.ok(email.html.includes(subtype==='day-charter'?'1 day':'3'));assert.ok(email.html.includes('6, 9'));}}}}],
  ['Private Day Tour is categorized under day-trips with correct canonical URL', () => {
    const dayTrips = getPackagesByParentCategory('day-trips');
    const privateDayPkg = dayTrips.find(p => p.id === 'private-custom-experience' || p.slug === 'private-custom');
    assert.ok(privateDayPkg, 'Private Day Tour found under day-trips');
    assert.equal(privateDayPkg.enPath, '/san-blas-day-trips/private-custom');
  }],
  ['Hotel pickup placeholder does not contain optional tag', () => {
    const src = fs.readFileSync('src/components/planner/PrivateCustomFlow.tsx', 'utf8');
    assert.ok(!src.includes('City (Optional)'));
    assert.ok(!src.includes('Panamá (Opcional)'));
  }]
];
let passed=0;
for(const [name,test] of cases){try{test();passed++;console.log('[PASS] '+name);}catch(error){console.error('[FAIL] '+name, error);}}
console.log(`TOTAL: ${cases.length} | PASSED: ${passed} | FAILED: ${cases.length-passed}`);
if(passed!==cases.length) process.exitCode=1;
