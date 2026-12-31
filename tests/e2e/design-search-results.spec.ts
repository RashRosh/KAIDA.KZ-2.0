import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { templateOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import type { SearchOffer } from '../../src/modules/search/contracts/search.contract';

const NOW = new Date('2026-11-05T08:00:00Z');
const id = (n: number) => `a4700000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const data = [
  ['Помидоры розовые тепличные', '1450', 'Павильон 12 · Зелёный базар', 'ул. Рыскулова, 58', 'Айгерим К.', 120, 1200],
  ['Помидоры «Бычье сердце» отборные, крупные, ящик 3 кг, сорт Малиновый гигант', '650', 'Магазин «Свежий ряд»', 'пр. Абая, 150', 'Нурлан Б.', 4320, 2800],
  ['Помидоры черри, упаковка 250 г', '1190', 'Дом. точка «Алмагуль»', 'мкр. Орбита-2, 14', 'Алмагуль С.', 40, 5100],
  ['Помидоры алматинские, грунт', '890', 'Рынок «Жетысу», ряд 7', 'ул. Тастак, 21', 'Серик Т.', 1440, 3400],
] as const;
const offers: SearchOffer[] = data.map((row, i) => ({
  id:id(i+1), product:{id:null,name:row[0]}, seller:{id:id(20+i),displayName:row[4]},
  location:{id:id(30+i),name:row[2],addressText:row[3],openingHours:templateOpeningHours(),contacts:{
    ...(i !== 2 ? {phoneE164:'+77000000001'} : {}), ...(i === 0 || i === 2 ? {whatsappPhoneE164:'+77000000001'} : {}), ...(i === 0 ? {telegramUsername:'kaida_test'} : {}),
  }}, price:{amount:row[1],currency:'KZT',unit:i===1?'500 г':i===2?'упак.':'кг'},
  sellerComment:null, routeAvailable:true, ...(i!==2 ? {coverPhotoId:id(40+i)} : {}),
  actuality:{days:Math.floor(row[5]/1440),ageing:row[5]>=2880},
  lastConfirmedAt:new Date(NOW.getTime()-row[5]*60000).toISOString(),distanceMeters:row[6],
}));

test('B03/B04 source parity: four cards, real age labels, one favourites load, 4nav, known/denied distance and320px menu', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Source viewport driven explicitly.');
  await page.setViewportSize({width:360,height:1060});
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition(_ok: unknown,fail: PositionErrorCallback){fail({code:1,message:'Denied',PERMISSION_DENIED:1,POSITION_UNAVAILABLE:2,TIMEOUT:3});}}});
  });
  let denied = false, loads = 0;
  await page.route('**/api/search?*',route=>route.fulfill({json:{query:'помидоры',resolvedProduct:null,offers:denied ? [offers[0], offers[3]].map((offer,i)=>({...offer,distanceMeters:undefined,...(i===1?{lastConfirmedAt:new Date(NOW.getTime()-300*60000).toISOString(),actuality:{days:0,ageing:false}}:{})})) : offers}}));
  await page.route('**/api/favourites?*',route=>{ loads++; return route.fulfill({json:{userId:id(80),count:2,favourites:offers.slice(0,2).map((offer,i)=>({id:id(90+i),offerId:offer.id,locationId:offer.location.id,savedAt:NOW.toISOString(),state:'available',offer}))}}); });
  for(const [n,file] of [[40,'tomatoes'],[41,'bullheart'],[43,'ground']] as const) {
    const svg=await readFile(`tests/fixtures/design-search/${file}.svg`,'utf8');
    await page.route(`**/media/photos/${id(n)}/thumb`,route=>route.fulfill({contentType:'image/svg+xml',body:svg}));
  }
  await page.goto('/?q=помидоры');
  await expect(page.getByRole('article')).toHaveCount(4);
  await expect(page.getByTestId('favourite-heart').first()).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('navigation').getByRole('link')).toHaveCount(4);
  await expect(page.getByRole('group',{name:'Примеры поиска'})).toHaveCount(0);
  await expect(page.getByTestId('opening-hours')).toHaveCount(0);
  for(const text of ['2 ч','3 дня','40 мин','1 день']) {
    const badge = page.getByRole('article').locator(`[aria-label^="Продавец подтвердил: ${text}"]`);
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText(text);
    await expect(badge).toHaveAttribute('title', new RegExp(`^Продавец подтвердил: ${text}`));
  }
  expect(loads).toBe(1);
  // Independent source measurements: catches legacy CSS winning the cascade (including centred hearts and badge placement).
  const metrics=await page.getByRole('article').first().evaluate(card=>{
    const heart=card.querySelector<HTMLElement>('[data-testid="favourite-heart"]')!;
    const photo=card.querySelector<HTMLElement>('img')!.parentElement!;
    const badge=photo.querySelector<HTMLElement>('[aria-label^="Продавец подтвердил:"]')!;
    const hb=heart.getBoundingClientRect(), cb=card.getBoundingClientRect(), pb=photo.getBoundingClientRect(), bb=badge.getBoundingClientRect();
    const badgeInsidePhoto = bb.left >= pb.left - 1 && bb.right <= pb.right + 1 && bb.top >= pb.top - 1 && bb.bottom <= pb.bottom + 1;
    const badgeBottomLeft = (bb.left - pb.left) <= 10 && (pb.bottom - bb.bottom) <= 10;
    const overlapsHeart = !(bb.right <= hb.left || bb.left >= hb.right || bb.bottom <= hb.top || bb.top >= hb.bottom);
    // Rounded to whole pixels: heart sits in the consistent top-right card corner (§04), photo stays 104×104, compact freshness pill sits bottom-left inside photo.
    return {photo:[Math.round(pb.width),Math.round(pb.height)],heartTop:Math.round(hb.top-cb.top),heartRight:Math.round(cb.right-hb.right),
      badgeInsidePhoto,badgeBottomLeft,overlapsHeart,
      price:getComputedStyle(card.querySelector('.pr')!).fontSize,
      pointWeight:getComputedStyle(card.querySelector('[data-testid="card-point"]')!).fontWeight,
      addressSize:getComputedStyle(card.querySelector('[data-testid="card-place"]')!).fontSize,
      radius:getComputedStyle(card).borderRadius};
  });
  expect(metrics.photo).toEqual([104,104]);
  expect(metrics.heartTop).toBeLessThanOrEqual(12);
  expect(metrics.heartRight).toBeLessThanOrEqual(12);
  expect({badgeInsidePhoto:metrics.badgeInsidePhoto,badgeBottomLeft:metrics.badgeBottomLeft,overlapsHeart:metrics.overlapsHeart}).toEqual({badgeInsidePhoto:true,badgeBottomLeft:true,overlapsHeart:false});
  expect({price:metrics.price,pointWeight:metrics.pointWeight,addressSize:metrics.addressSize,radius:metrics.radius}).toEqual({price:'22px',pointWeight:'500',addressSize:'13px',radius:'12px'});
  const distanceNote = page.getByText('Расстояния указаны по прямой', { exact: true });
  await expect(distanceNote).toHaveCount(1);
  await expect(distanceNote).toBeVisible();
  await expect(page.getByRole('article').first().getByRole('link',{name:/Маршрут до/})).toHaveText('1,2 км');
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:info.outputPath('B03-normal-360.png'),animations:'disabled'});
  denied=true;
  const trigger=page.getByRole('button',{name:/^Порядок результатов:/});
  await trigger.click();
  // Mixed units (кг, 500 г, упак.) -> UI-28-03 honest amount label.
  await page.getByRole('button',{name:/По сумме · меньше/}).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await trigger.click();
  await page.getByRole('button',{name:/Сначала ближе/}).click();
  const notice=page.getByRole('alert').filter({hasText:'Расстояние недоступно.'});
  await expect(notice).toBeVisible();
  await expect(notice.getByRole('button',{name:'Попробовать снова'})).toBeVisible();
  expect(await trigger.locator('span').first().evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  expect((await notice.boundingBox())!.y).toBeLessThan((await trigger.boundingBox())!.y);
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article').first().getByRole('link', { name: /Маршрут до/ })).toHaveText('Маршрут');
  await expect(distanceNote).toHaveCount(0);
  const navBox=(await page.getByRole('navigation').boundingBox())!;
  expect(navBox.y+navBox.height).toBeLessThanOrEqual(1060);
  expect(navBox.y).toBeGreaterThanOrEqual(990);
  await expect(page.getByRole('group',{name:'Порядок результатов'})).toHaveCount(0);
  await expect(page.getByRole('navigation')).toBeVisible();
  await page.screenshot({path:info.outputPath('B04-denied-360.png'),animations:'disabled'});
  await page.setViewportSize({width:320,height:800});
  await trigger.click();
  const menu=page.getByRole('group',{name:'Порядок результатов'});
  await expect(menu).toBeVisible();
  const box=(await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x+box.width).toBeLessThanOrEqual(320);
});

test('B03 loading/error/retry/correction: matching state screenshots and the correction above order', async ({page}, info) => {
  test.skip(info.project.name !== 'mobile', 'Source viewport driven explicitly.');
  await page.setViewportSize({width:360,height:1060});
  await page.clock.setFixedTime(NOW);
  let release:()=>void=()=>{};
  const waiting=new Promise<void>(resolve=>{release=resolve;});
  let stage='loading';
  await page.route('**/api/favourites?*',route=>route.fulfill({status:401,json:{}}));
  await page.route('**/api/search?*',async route=>{
    if(stage==='loading') await waiting;
    return stage==='error' ? route.fulfill({status:503,json:{}}) : route.fulfill({json:{query:stage==='correction'?'помидорі':'помидоры',resolvedProduct:null,offers, ...(stage==='correction'?{correction:{from:'помидорі',to:'помидоры'}}:{})}});
  });
  for(const [n,file] of [[40,'tomatoes'],[41,'bullheart'],[43,'ground']] as const) {
    const svg=await readFile(`tests/fixtures/design-search/${file}.svg`,'utf8');
    await page.route(`**/media/photos/${id(n)}/thumb`,route=>route.fulfill({contentType:'image/svg+xml',body:svg}));
  }
  await page.goto('/?q=помидоры');
  await expect(page.getByTestId('search-skeleton')).toHaveCount(4);
  await page.screenshot({path:info.outputPath('B03-loading-360.png'),animations:'disabled'});
  stage='error'; release();
  await expect(page.getByRole('alert').filter({hasText:'Не удалось выполнить поиск.'})).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  await page.screenshot({path:info.outputPath('B03-error-360.png'),animations:'disabled'});
  stage='ready';
  await page.getByRole('button',{name:'Повторить',exact:true}).click();
  await expect(page.getByRole('article')).toHaveCount(4);
  stage='correction';
  await page.goto('/?q=помидорі');
  const link=page.getByRole('link',{name:'Искать «помидорі» как введено',exact:true});
  await expect(link).toBeVisible();
  const order=page.getByRole('button',{name:/^Порядок результатов:/});
  expect((await link.boundingBox())!.y).toBeLessThan((await order.boundingBox())!.y);
  await page.screenshot({path:info.outputPath('B03-correction-360.png'),animations:'disabled'});
});

test('source press feedback: whole heart97%, nav pill94%, reduced motion has no scaling', async ({page}, info) => {
  test.skip(info.project.name !== 'mobile', 'One source-motion check is enough.');
  await page.goto('/?q=Баранина');
  const heart=page.getByTestId('favourite-heart').first();
  await expect(heart).toBeEnabled();
  const nav=page.getByRole('navigation').getByRole('link',{name:'Поиск',exact:true});
  const pill=nav.locator('[data-part="nav-pill"]');
  for(const reduced of [false,true]) {
    await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
    for(const [target,visual,scale] of [[heart,heart,.97],[nav,pill,.94]] as const) {
      const box=(await target.boundingBox())!;
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down();
      await expect.poll(()=>visual.evaluate(el=>getComputedStyle(el).transform)).toBe(reduced?'none':`matrix(${scale}, 0, 0, ${scale}, 0, 0)`);
      if(target===heart) expect(await heart.locator('svg').evaluate(el=>getComputedStyle(el).transform)).toBe('none');
      else expect(await nav.evaluate(el=>getComputedStyle(el).transform)).toBe('none');
      await page.mouse.move(0,0); await page.mouse.up();
    }
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
