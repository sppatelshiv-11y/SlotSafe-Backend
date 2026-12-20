// Offline evaluation: retrieval only, not Gemini generation quality.
const {keywordRank,profilePolicies}=require('../src/services/assistant');
const docs=profilePolicies({holdSeconds:300});
const fixtures=[
 ['How do I cancel a booking?','cancel'],['Cancellation releases the slot','cancel'],
 ['How do I confirm my hold?','booking'],['How many seconds is my reservation held?','booking'],
 ['Can I reschedule my appointment?','reschedule'],['Same worker and service reschedule','reschedule'],
 ['Worker registration and administrator approval','worker'],['Proof of identity verified?','worker'],
 ['Worker request additional services','services'],['Remove an offered category','services'],
 ['Availability and pricing','availability'],['Live catalog search and available appointment times','availability']
];
let hit1=0,hit3=0;
for(const [query,expected] of fixtures){
 const got=keywordRank(query,docs).map(d=>d.id);
 hit1+=Number(got[0]===expected);hit3+=Number(got.includes(expected));
 console.log(JSON.stringify({query,expected,results:got,hitAt3:got.includes(expected)}));
}
console.log(JSON.stringify({mode:'offline keyword policy retrieval',queries:fixtures.length,hitAt1:hit1/fixtures.length,hitAt3:hit3/fixtures.length}));
