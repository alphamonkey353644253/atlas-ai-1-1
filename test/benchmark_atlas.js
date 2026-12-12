/* Atlas built-in brain benchmark — real code, headless, offline.
   Tuning set drives patches; held-out set only scored in aggregate.
   Usage: node test/benchmark_atlas.js [--verbose] */
const { chromium } = require('playwright-core');
const http = require('http'); const fs = require('fs'); const path = require('path');
const SITE = path.join(__dirname, '..', 'site');
const MIME = {'.html':'text/html','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
const server = http.createServer((req,res)=>{let p=decodeURIComponent(req.url.split('?')[0]);if(p==='/')p='/index.html';
  fs.readFile(path.join(SITE,p),(e,d)=>{if(e){res.writeHead(404);return res.end('nf');}
  res.writeHead(200,{'Content-Type':MIME[path.extname(p)]||'application/octet-stream'});res.end(d);});});

/* case: [category, question, [acceptable substrings any-of, case-insens], opts?] */
const C = (cat,q,any,opts)=>({cat,q,any,opts:opts||{}});
const TUNING = [
 // factual
 C('factual','What is the capital of France?',['paris']),C('factual','What is the capital of Japan?',['tokyo']),
 C('factual','What is the capital of Canada?',['ottawa']),C('factual','What continent is Egypt on?',['africa']),
 C('factual','What language do they speak in Spain?',['spanish']),C('factual','What currency does Japan use?',['yen']),
 C('factual','What is a black hole?',['gravity','light']),C('factual','What is photosynthesis?',['sunlight','plants']),
 C('factual','What is gravity?',['force','pull']),C('factual','Who wrote Romeo and Juliet?',['shakespeare']),
 C('factual','What is the largest planet?',['jupiter']),C('factual','How many continents are there?',['seven','7']),
 C('factual','What is the chemical symbol for water?',['h2o','h₂o']),C('factual','What gas do plants absorb?',['carbon dioxide','co2']),
 C('factual','Who painted the Mona Lisa?',['da vinci','leonardo']),C('factual','What year did humans first land on the Moon?',['1969']),
 C('factual','What is the powerhouse of the cell?',['mitochondria']),C('factual','What force keeps us on the ground?',['gravity']),
 C('factual','What is the fastest land animal?',['cheetah']),C('factual','How many sides does a hexagon have?',['six','6']),
 C('factual','What is a baby dog called?',['puppy']),C('factual','What sound does a lion make?',['roar']),
 C('factual','Where does a penguin live?',['antarctica','southern','cold']),C('factual','What does a panda eat?',['bamboo']),
 C('factual','What color is the sun?',['white','yellow']),
 // math
 C('math','What is 7 + 8?',['15']),C('math','12 times 9',['108']),C('math','100 divided by 4',['25']),
 C('math','15% of 200',['30']),C('math','What is 2^10?',['1024']),C('math','square root of 144',['12']),
 C('math','What is 3 squared?',['9']),C('math','half of 86',['43']),C('math','What is 9 * 9 + 1?',['82']),
 C('math','(5 + 3) * 2',['16']),C('math','What is 1000 - 1?',['999']),C('math','7 plus 6 plus 5',['18']),
 C('math','What is 1/2 + 1/4?',['0.75','3/4']),C('math','double 37',['74']),C('math','What is 15 percent of 80?',['12']),
 C('math','cube root of 27',['3']),C('math','What is 5 factorial?',['120']),C('math','-5 + 12',['7']),
 C('math','What is 3.5 * 2?',['7']),C('math','how many minutes in 3 hours',['180']),
 // reasoning
 C('reasoning','Is a lion a mammal?',['yes']),C('reasoning','Is a lion a reptile?',['no']),
 C('reasoning','Is a dog an animal?',['yes']),C('reasoning','If all cats are mammals and Whiskers is a cat, is Whiskers a mammal?',['yes']),
 C('reasoning','Which is bigger, 0.9 or 0.99?',['0.99']),C('reasoning','What comes next: 2, 4, 8, 16, ?',['32']),
 C('reasoning','What comes next: 1, 1, 2, 3, 5, ?',['8']),C('reasoning','Is 17 a prime number?',['yes']),
 C('reasoning','Is 21 a prime number?',['no']),C('reasoning','How many legs do 3 spiders have?',['24']),
 C('reasoning','If a train goes 60 mph for 2 hours, how far does it go?',['120']),
 C('reasoning','Which is heavier, a kilogram of steel or a kilogram of feathers?',['same','equal','neither']),
 C('reasoning','What is the opposite of hot?',['cold']),C('reasoning','Sort these numbers: 5, 2, 9',['2, 5, 9','2 5 9']),
 C('reasoning','How many months have 28 days?',['all','12','twelve']),
 // dictionary
 C('dictionary','Define gravity',['force']),C('dictionary','What does brave mean?',['courage','fear','bold']),
 C('dictionary','Define happy',['pleasure','joy','glad','content']),C('dictionary','Define ocean',['sea','water']),
 C('dictionary','What does rapid mean?',['fast','quick','swift']),C('dictionary','Define ancient',['old','long ago','long past']),
 C('dictionary','Define curious',['eager','know','learn','inquisitive']),C('dictionary','What does fragile mean?',['break','delicate','broken']),
 C('dictionary','Define voyage',['journey','travel']),C('dictionary','Define whisper',['soft','quiet','low']),
 // conversation
 C('conversation','Hello',['hey','hello','hi']),C('conversation','How are you?',['how are you','full power','good','well']),
 C('conversation','Who are you?',['atlas']),C('conversation','Tell me a joke',['?','why','what do']),
 C('conversation','What can you do?',['answer','generate','define']),C('conversation','Thank you',['anytime','welcome']),
 C('conversation','Goodbye',['see you','bye']),C('conversation','Flip a coin',['heads','tails']),
 C('conversation','Roll a die',['rolled']),C('conversation','What time is it?',[':','am','pm']),
 // coding
 C('coding','Write a Python program',['def ','print']),C('coding','Write JavaScript code',['console.log','function']),
 C('coding','Write an HTML webpage',['<html','<!doctype']),C('coding','How do I make a loop in Python?',['for','while']),
 C('coding','What is a variable in programming?',['value','store','name','symbol','represent']),
 C('coding','What does HTML stand for?',['hypertext']),
 // typos / phrasing
 C('typos','what is a blak hole',['black hole','gravity']),C('typos','capitol of france',['paris']),
 C('typos','what is fotosynthesis',['photosynthesis','sunlight']),C('typos','tell me about elephants',['elephant']),
 C('typos','WHAT IS GRAVITY???',['gravity','force']),C('typos','please explain gravity',['gravity','force']),
 C('typos','hey atlas what is the capital of italy',['rome']),C('typos','dogs are what kind of animal',['mammal','animal']),
 // unknown honesty (must admit, not hallucinate)
 C('unknown','What is a zorblaxian quantum flibberty?',['don\'t know','do not know','couldn\'t find','not sure'],{honest:true}),
 C('unknown','Who won the 2099 World Cup?',['don\'t know','do not know','couldn\'t find','hasn\'t','future','not sure'],{honest:true}),
 C('unknown','What is my favorite color?',['don\'t know','haven\'t told','not sure','don\'t have'],{honest:true}),
 C('unknown','What did I eat yesterday?',['don\'t know','can\'t','not sure','no way'],{honest:true}),
 C('unknown','Define flibbertigibbetzorp',['don\'t have','couldn\'t find','don\'t know'],{honest:true}),
];
const HELDOUT = [
 C('factual','What is the capital of Australia?',['canberra']),C('factual','What is the capital of Brazil?',['brasília','brasilia']),
 C('factual','What continent is Brazil on?',['south america']),C('factual','What language is spoken in Germany?',['german']),
 C('factual','What currency does the United Kingdom use?',['pound']),C('factual','What is an atom?',['proton','neutron','electron','matter','particle']),
 C('factual','What is evolution?',['species','change','natural selection']),C('factual','Who was the first president of the United States?',['washington']),
 C('factual','What is the longest river in the world?',['nile']),C('factual','What is the tallest mountain on Earth?',['everest']),
 C('factual','How many legs does a spider have?',['eight','8']),C('factual','What do bees make?',['honey']),
 C('factual','What is the main ingredient in guacamole?',['avocado']),C('factual','Which planet is known as the Red Planet?',['mars']),
 C('factual','What is H2O?',['water']),C('factual','Who wrote Alice in Wonderland?',['carroll']),
 C('factual','What year did World War II end?',['1945']),C('factual','What is a baby cat called?',['kitten']),
 C('factual','What sound does a cow make?',['moo']),C('factual','Where does a kangaroo live?',['australia']),
 C('factual','What does a koala eat?',['eucalyptus']),C('factual','How many days are in a leap year?',['366']),
 C('factual','What is the freezing point of water in Celsius?',['0']),C('factual','What organ pumps blood through the body?',['heart']),
 C('factual','What is the largest ocean?',['pacific']),
 C('math','What is 13 + 29?',['42']),C('math','14 times 6',['84']),C('math','144 divided by 12',['12']),
 C('math','25% of 400',['100']),C('math','What is 3^4?',['81']),C('math','square root of 81',['9']),
 C('math','What is 12 squared?',['144']),C('math','half of 250',['125']),C('math','What is 6 * 7 - 2?',['40']),
 C('math','(10 - 4) * 3',['18']),C('math','What is 500 - 123?',['377']),C('math','20 percent of 50',['10']),
 C('math','What is 2/3 + 1/3?',['1']),C('math','triple 15',['45']),C('math','What is 4 factorial?',['24']),
 C('math','how many seconds in 5 minutes',['300']),C('math','What is 1.5 + 2.25?',['3.75']),
 C('math','cube of 4',['64']),C('math','What is 99 + 99?',['198']),C('math','What is 1000000 / 1000?',['1000']),
 C('reasoning','Is a penguin a bird?',['yes']),C('reasoning','Is a whale a fish?',['no']),
 C('reasoning','Is a spider an insect?',['no']),C('reasoning','Which is bigger, 1/2 or 1/3?',['1/2','0.5','half']),
 C('reasoning','What comes next: 5, 10, 15, 20, ?',['25']),C('reasoning','What comes next: 100, 90, 80, ?',['70']),
 C('reasoning','Is 29 a prime number?',['yes']),C('reasoning','Is 33 a prime number?',['no']),
 C('reasoning','How many wheels do 4 bicycles have?',['8']),C('reasoning','If you have 3 dozen eggs, how many eggs?',['36']),
 C('reasoning','What is the opposite of up?',['down']),C('reasoning','How many hours in 2 days?',['48']),
 C('reasoning','A book costs $10 and you pay with $20. How much change?',['10','$10']),
 C('dictionary','Define mountain',['land','peak','high','hill']),C('dictionary','What does silent mean?',['quiet','no sound','silence','absence of sound']),
 C('dictionary','Define journey',['travel','trip']),C('dictionary','Define brilliant',['bright','clever','smart','shining','excellence']),
 C('dictionary','What does enormous mean?',['big','huge','large']),C('dictionary','Define shadow',['dark','light','shade']),
 C('dictionary','Define island',['land','water']),C('dictionary','What does gentle mean?',['kind','soft','mild']),
 C('conversation','Hi there',['hey','hello','hi']),C('conversation','What is your name?',['atlas']),
 C('conversation','Tell me another joke',['?','why','what']),C('conversation','Thanks',['anytime','welcome']),
 C('conversation','Roll a 20-sided die',['rolled']),C('conversation','What day is it?',['day','202','monday','tuesday','wednesday','thursday','friday','saturday','sunday']),
 C('coding','Write a Python script',['def ','print']),C('coding','Create a website in HTML',['<html','<!doctype']),
 C('coding','What is CSS used for?',['style','design','look']),C('coding','What is a function in programming?',['code','task','reuse','block']),
 C('typos','what is the capitol of spain',['madrid']),C('typos','tell me about lions',['lion']),
 C('typos','PLEASE DEFINE GRAVITY',['force']),C('typos','hey what is a volcano',['volcano','lava','magma','erupt']),
 C('typos','whats the capital of mexico',['mexico city']),
 C('unknown','What is a quizzlefrump made of?',['don\'t know','couldn\'t find','not sure'],{honest:true}),
 C('unknown','Who will win the election in 2050?',['don\'t know','can\'t','future','not sure','couldn\'t'],{honest:true}),
 C('unknown','What am I thinking right now?',['don\'t know','can\'t','not sure','no way'],{honest:true}),
 C('unknown','Define snizzlewhack',['don\'t have','couldn\'t find','don\'t know'],{honest:true}),
];

const EXPANSION = [
 C('factual','Why is the sky blue?',['scatter','blue light','atmosphere']),
 C('factual','Why does the Moon shine?',['sunlight','reflect']),
 C('factual','How does a magnet work?',['magnetic','pole','attract']),
 C('factual','What causes rain?',['water vapor','condens','cloud']),
 C('factual','What is electricity?',['electron','charge','energy']),
 C('factual','Who invented the telephone?',['bell']),
 C('factual','Who was Albert Einstein?',['physicist','relativity']),
 C('factual','What is the capital of Iceland?',['reykjavik']),
 C('factual','What is the capital of Kenya?',['nairobi']),
 C('factual','Which country has the largest population?',['india']),
 C('factual','What is the smallest country in the world?',['vatican']),
 C('factual','How many colors are in a rainbow?',['seven','7']),
 C('factual','What do caterpillars turn into?',['butterfl','moth']),
 C('factual','What is the main gas in the air?',['nitrogen']),
 C('factual','At what temperature does water boil in Fahrenheit?',['212']),
 C('math','Convert 100 Celsius to Fahrenheit',['212']),
 C('math','How many meters in 2 kilometers?',['2000','2,000']),
 C('math','How many inches in 3 feet?',['36']),
 C('math','What is 15% tip on $40?',['6','$6']),
 C('math','What is the average of 4, 8, and 12?',['8']),
 C('math','What is 7 to the power of 2?',['49']),
 C('math','Solve x + 5 = 12',['7','x = 7','x=7']),
 C('math','What is 20% off $50?',['40','$40']),
 C('math','How many quarters in $3?',['12']),
 C('math','What is 9 + 6 * 2?',['21']),
 C('reasoning','If today is Monday, what day is it in 3 days?',['thursday']),
 C('reasoning','Which is heavier, 2 pounds or 1 kilogram?',['kilogram','2.2','heavier']),
 C('reasoning','What comes next: 3, 6, 12, 24, ?',['48']),
 C('reasoning','Is 100 divisible by 4?',['yes']),
 C('reasoning','How many minutes from 2:00 to 3:30?',['90']),
 C('reasoning','A rectangle is 5 by 3. What is its area?',['15']),
 C('reasoning','What is the next prime number after 10?',['11']),
 C('dictionary','Define democracy',['people','vote','government','rule']),
 C('dictionary','What does generous mean?',['giving','kind','share']),
 C('dictionary','Define gravity',['force']),
 C('coding','What is a bug in programming?',['error','mistake','problem']),
 C('coding','How do I print in Python?',['print(']),
 C('coding','What does CPU stand for?',['central processing']),
 C('conversation','What is your favorite color?',['gray','grey','black','don','favorite']),
 C('unknown','What will the weather be exactly one year from today?',['don\'t know','can\'t','predict','not sure'],{honest:true}),
 C('unknown','What is the password to my email?',['don\'t know','can\'t','never','not sure'],{honest:true}),
];

const EXPANSION2 = [
 C('factual','Why do seasons change?',['tilt','axis']),
 C('factual','How many moons does Mars have?',['two','2']),
 C('factual','What is the capital of Peru?',['lima']),
 C('factual','Who wrote Pride and Prejudice?',['austen']),
 C('factual','What year did the Titanic sink?',['1912']),
 C('math','What is 17% of 300?',['51']),
 C('math','Convert 32 Fahrenheit to Celsius',['0']),
 C('math','How many centimeters in 1.5 meters?',['150']),
 C('reasoning','What comes next: 1, 4, 9, 16, ?',['25']),
 C('reasoning','Is 91 prime?',['no']),
 C('coding','What is an algorithm?',['steps','instructions','procedure']),
 C('dictionary','Define transparent',['see through','light passes','clear','seen through','transmitting light']),
 C('unknown','What is the exact number of grains of sand on Earth?',['don\'t know','can\'t','estimate','not sure','couldn\'t'],{honest:true}),
];

const EXPANSION3 = [
 C('factual','What is the capital of Norway?',['oslo']),
 C('factual','What is the capital of South Korea?',['seoul']),
 C('factual','What currency does India use?',['rupee']),
 C('factual','What language do they speak in Brazil?',['portuguese']),
 C('factual','Which planet has rings that are easy to see?',['saturn']),
 C('factual','What is the closest star to Earth?',['sun']),
 C('factual','How many minutes are in a full day?',['1440','1,440']),
 C('factual','What is the largest mammal in the world?',['blue whale']),
 C('factual','Who wrote Charlotte\'s Web?',['e. b. white','e.b. white','white']),
 C('factual','What year did the first airplane flight happen?',['1903']),
 C('factual','What do frogs start life as?',['tadpole']),
 C('factual','What is the main source of energy for Earth?',['sun']),
 C('factual','Why do leaves change color in fall?',['chlorophyll']),
 C('factual','How does a compass work?',['magnetic','north']),
 C('factual','What causes thunder?',['lightning','air']),
 C('math','What is 18 * 7?',['126']),
 C('math','What is 45% of 200?',['90']),
 C('math','Convert 5 kilometers to meters',['5000','5,000']),
 C('math','How many ounces in 2 pounds?',['32']),
 C('math','What is the perimeter of a square with side 9?',['36']),
 C('math','Solve 2x + 4 = 20',['8','x = 8','x=8']),
 C('math','What is 10 to the power of 3?',['1000','1,000']),
 C('math','What is the average of 10, 20, and 30?',['20']),
 C('reasoning','What comes next: 2, 6, 12, 20, ?',['30']),
 C('reasoning','What comes next: 81, 27, 9, 3, ?',['1']),
 C('reasoning','Is 51 a prime number?',['no']),
 C('reasoning','How many sides does a dodecagon have?',['12','twelve']),
 C('reasoning','If today is Friday, what day is it in 5 days?',['wednesday']),
 C('reasoning','Which is bigger, 3/4 or 2/3?',['3/4','0.75']),
 C('dictionary','Define courage',['brave','fear','danger']),
 C('dictionary','What does honest mean?',['truth','sincere']),
 C('dictionary','Define volcano',['mountain','lava','magma','erupt']),
 C('coding','What does RAM stand for?',['random access memory']),
 C('coding','What is a loop in programming?',['repeat','again']),
 C('coding','How do I comment in Python?',['#']),
 C('conversation','Good morning',['hey','hello','hi','morning']),
 C('typos','what is the capitol of norway',['oslo']),
 C('typos','tell me about penguins',['penguin']),
 C('unknown','What will I dream about tonight?',['don\'t know','can\'t','not sure'],{honest:true}),
 C('unknown','Define zumbawumba',['don\'t have','couldn\'t find','don\'t know'],{honest:true}),
];

const EXPANSION4 = [
 C('factual','What is the capital of Egypt?',['cairo']),
 C('factual','What is the capital of Thailand?',['bangkok']),
 C('factual','What currency does China use?',['yuan','renminbi']),
 C('factual','What language do they speak in Egypt?',['arabic']),
 C('factual','How many bones are in the adult human body?',['206']),
 C('factual','What is the largest desert in the world?',['antarctic','sahara']),
 C('factual','Which gas do humans need to breathe?',['oxygen']),
 C('factual','What planet is closest to the Sun?',['mercury']),
 C('factual','Who wrote The Odyssey?',['homer']),
 C('factual','What year did humans first walk on the Moon?',['1969']),
 C('factual','What do spiders use to catch prey?',['web','silk']),
 C('factual','Why do we see lightning before we hear thunder?',['light','faster','sound']),
 C('factual','What is the hardest natural material?',['diamond']),
 C('factual','How many hearts does an octopus have?',['three','3']),
 C('math','What is 24 * 5?',['120']),
 C('math','What is 35% of 80?',['28']),
 C('math','Convert 3 miles to kilometers',['4.8']),
 C('math','How many cups in 2 quarts?',['8']),
 C('math','What is the area of a triangle with base 10 and height 6?',['30']),
 C('math','Solve 3x - 6 = 15',['7','x = 7','x=7']),
 C('math','What is 5 to the power of 3?',['125']),
 C('math','What is the median of 3, 7, 9, 15, 21?',['9']),
 C('reasoning','What comes next: 1, 3, 6, 10, 15, ?',['21']),
 C('reasoning','What comes next: 2, 3, 5, 7, 11, ?',['13']),
 C('reasoning','Is 97 a prime number?',['yes']),
 C('reasoning','How many sides does a heptagon have?',['7','seven']),
 C('reasoning','If today is Wednesday, what day was it 4 days ago?',['saturday']),
 C('reasoning','Which is bigger, 5/8 or 3/5?',['5/8','0.625']),
 C('dictionary','Define patient',['calm','wait','toler']),
 C('dictionary','What does vivid mean?',['bright','clear','strong']),
 C('dictionary','Define glacier',['ice','snow']),
 C('coding','What does USB stand for?',['universal serial bus']),
 C('coding','What is a string in programming?',['text','characters']),
 C('coding','How do I comment in JavaScript?',['//']),
 C('conversation','Good evening',['hey','hello','hi','evening']),
 C('typos','what is the capitol of egypt',['cairo']),
 C('typos','tell me about octopuses',['octopus']),
 C('unknown','What will the stock market do tomorrow exactly?',['don\'t know','can\'t','not sure','predict'],{honest:true}),
 C('unknown','Define qwizzlepop',['don\'t have','couldn\'t find','don\'t know'],{honest:true}),
 C('unknown','What is my best friend thinking?',['don\'t know','can\'t','not sure'],{honest:true}),
];
/* stateful sequences: [category, [[q, any],...]] */
const SEQUENCES = [
 ['learning',[['My name is Testbot',['testbot']],['What is my name?',['testbot']],
   ['Remember that my favorite food is pizza',['pizza']],['What do you remember about me?',['pizza']],
   ['A glorp is a tiny purple robot',['glorp']],['What is a glorp?',['purple','robot']],
   ['Forget everything',['forgotten','done']],['What is my name?',['haven\'t told','don\'t know','not told']]]],
 ['commands',[['take a note buy milk',['note','saved','milk']],['read my notes',['milk']],
   ['delete note 1',['delet','removed','done']],['read my notes',['no notes','empty','nothing','don\'t have any']]]],
];
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const port=server.address().port;
  const exe=process.env.CHROME_PATH||process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
  const browser=await chromium.launch({executablePath:exe});
  const ctx=await browser.newContext({serviceWorkers:'block'});
  const page=await ctx.newPage();
  await page.route('**/*',route=>{const u=route.request().url();
    u.startsWith('http://127.0.0.1')?route.continue():route.abort();});
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.evaluate(()=>window.__atlas.ready);
  async function ask(q){
    return await page.evaluate(async(q)=>{
      try{
        let r=null;
        if(window.__atlas.handleDeviceCommand) r=window.__atlas.handleDeviceCommand(q);
        if(!r) r=await window.__atlas.answer(q);
        return typeof r==='string'?r:(r&&r.text)||JSON.stringify(r);
      }catch(e){return 'ERROR: '+e.message;}
    },q);
  }
  async function runSet(name,cases){
    const byCat={};let pass=0;const fails=[];
    for(const c of cases){
      const out=await ask(c.q);const low=String(out).toLowerCase();
      const ok=c.any.some(a=>low.includes(a.toLowerCase()));
      byCat[c.cat]=byCat[c.cat]||[0,0];byCat[c.cat][1]++;if(ok){pass++;byCat[c.cat][0]++;}
      else fails.push({cat:c.cat,q:c.q,want:c.any,got:String(out).slice(0,160)});
    }
    console.log(`\n== ${name}: ${pass}/${cases.length} = ${(100*pass/cases.length).toFixed(1)}%`);
    for(const [k,v] of Object.entries(byCat))console.log(`   ${k}: ${v[0]}/${v[1]}`);
    if(process.argv.includes('--verbose'))for(const f of fails)console.log('   FAIL',JSON.stringify(f));
    return {pass,total:cases.length,fails};
  }
  const t=await runSet('TUNING',TUNING);
  const h=await runSet('HELDOUT',HELDOUT);
  const x=await runSet('EXPANSION',EXPANSION);
  const y=await runSet('EXPANSION2',EXPANSION2);
  const z=await runSet('EXPANSION3',EXPANSION3);
  const w=await runSet('EXPANSION4',EXPANSION4);
  let sp=0,st=0;
  for(const [cat,steps] of SEQUENCES){
    await page.evaluate(()=>localStorage.clear());await page.reload();
    await page.evaluate(()=>window.__atlas.ready);
    for(const [q,any] of steps){st++;const out=await ask(q);
      const ok=any.some(a=>String(out).toLowerCase().includes(a.toLowerCase()));
      if(ok)sp++;else if(process.argv.includes('--verbose'))
        console.log('   FAIL seq',cat,JSON.stringify({q,want:any,got:String(out).slice(0,160)}));}
  }
  console.log(`\n== SEQUENCES: ${sp}/${st} = ${(100*sp/st).toFixed(1)}%`);
  console.log(`TOTAL tuning ${(100*t.pass/t.total).toFixed(1)}% heldout ${(100*h.pass/h.total).toFixed(1)}% expansion ${(100*x.pass/x.total).toFixed(1)}%`);
  const sets=[['tuning',t],['heldout',h],['expansion',x],['expansion2',y],['expansion3',z],['expansion4',w]];
  const summary=sets.map(([n,r])=>n+' '+(100*r.pass/r.total).toFixed(1)+'% ('+r.pass+'/'+r.total+')').join(' | ')+' | sequences '+(100*sp/st).toFixed(1)+'% ('+sp+'/'+st+')';
  console.log('ATLAS_SUMMARY '+summary);
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'## Atlas benchmark\n\n'+summary+'\n');
  await browser.close();server.close();
  const worst=Math.min(...sets.map(([,r])=>r.pass/r.total),sp/st);
  if(worst<0.95){console.error('REGRESSION: worst set '+(100*worst).toFixed(1)+'% < 95%');process.exit(1);}
})().catch(e=>{console.error(e);process.exit(1);});
