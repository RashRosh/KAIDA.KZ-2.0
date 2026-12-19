import { describe, expect, it } from 'vitest';
import { formatMarketLocation } from '../../src/modules/locations/market/format-market-location';

// B-MARKET-TEXT §3.4: the seller's voluntary text place inside a market, as the buyer reads it.
const zelenyy = { nameRu: 'Зелёный базар', nameKk: 'Көк базар' };
const empty = { market: null, customName: null, pavilion: null, row: null, stall: null, landmark: null };

describe('formatMarketLocation', () => {
  it('builds the RU and KK summary from the filled parts and keeps the landmark apart', () => {
    const place = { ...empty, market: zelenyy, pavilion: '2', row: '4', stall: '15', landmark: 'Вход с ул. Зенкова' };
    expect(formatMarketLocation(place, 'ru')).toEqual({
      marketName: 'Зелёный базар',
      summaryLine: 'Зелёный базар · пав. 2, ряд 4, место 15',
      landmarkLine: 'Ориентир: Вход с ул. Зенкова',
    });
    expect(formatMarketLocation(place, 'kk')).toEqual({
      marketName: 'Көк базар',
      summaryLine: 'Көк базар · пав. 2, қатар 4, орын 15',
      landmarkLine: 'Бағдар: Вход с ул. Зенкова',
    });
  });

  it('shows only what the seller filled in', () => {
    expect(formatMarketLocation({ ...empty, market: zelenyy, row: '4' }, 'ru'))
      .toEqual({ marketName: 'Зелёный базар', summaryLine: 'Зелёный базар · ряд 4', landmarkLine: null });
    expect(formatMarketLocation({ ...empty, market: zelenyy }, 'ru'))
      .toEqual({ marketName: 'Зелёный базар', summaryLine: 'Зелёный базар', landmarkLine: null });
    expect(formatMarketLocation({ ...empty, pavilion: '7', stall: '3' }, 'ru'))
      .toEqual({ marketName: null, summaryLine: 'пав. 7, место 3', landmarkLine: null });
    expect(formatMarketLocation({ ...empty, landmark: 'У главного входа' }, 'kk'))
      .toEqual({ marketName: null, summaryLine: null, landmarkLine: 'Бағдар: У главного входа' });
  });

  it('never doubles a word the seller already wrote', () => {
    const place = { ...empty, market: zelenyy, pavilion: 'Павильон 2', row: 'Ряд 4', stall: 'Бутик 15' };
    expect(formatMarketLocation(place, 'ru')!.summaryLine).toBe('Зелёный базар · Павильон 2, Ряд 4, Бутик 15');
    expect(formatMarketLocation({ ...empty, pavilion: 'пав. 2', stall: 'Место 15' }, 'ru')!.summaryLine).toBe('пав. 2, Место 15');
    expect(formatMarketLocation({ ...empty, stall: 'Контейнер 118' }, 'ru')!.summaryLine).toBe('Контейнер 118');
    expect(formatMarketLocation({ ...empty, pavilion: 'Сектор Б', row: 'қатар 3', stall: 'орын 9' }, 'kk')!.summaryLine).toBe('Сектор Б, қатар 3, орын 9');
    // a name, not a label: «Мясной» still reads as a pavilion
    expect(formatMarketLocation({ ...empty, pavilion: 'Мясной' }, 'ru')!.summaryLine).toBe('пав. Мясной');
    // a word that only starts like a label is not a label
    expect(formatMarketLocation({ ...empty, pavilion: 'Павлин' }, 'ru')!.summaryLine).toBe('пав. Павлин');
    // a word that merely begins with a label word is the seller's own text, so the label is still added
    expect(formatMarketLocation({ ...empty, row: 'рядом со входом' }, 'ru')!.summaryLine).toBe('ряд рядом со входом');
    expect(formatMarketLocation({ ...empty, row: 'қатарлас' }, 'kk')!.summaryLine).toBe('қатар қатарлас');
    expect(formatMarketLocation({ ...empty, pavilion: 'Залив', stall: 'Местный' }, 'ru')!.summaryLine).toBe('пав. Залив, место Местный');
    expect(formatMarketLocation({ ...empty, pavilion: 'Блокпост 2', stall: 'Бутиковый 3' }, 'ru')!.summaryLine).toBe('пав. Блокпост 2, место Бутиковый 3');
    // a label followed by a digit, a dot, «№» or the end is still recognised
    expect(formatMarketLocation({ ...empty, row: 'ряд4', stall: '№15' }, 'ru')!.summaryLine).toBe('ряд4, №15');
    expect(formatMarketLocation({ ...empty, row: 'Ряд №4', pavilion: 'Павильона 2' }, 'ru')!.summaryLine).toBe('Павильона 2, Ряд №4');
  });

  it('shows a custom market name as the seller wrote it, in every locale', () => {
    const place = { ...empty, customName: 'Рынок «Шыгыс»', row: '2' };
    expect(formatMarketLocation(place, 'ru')).toEqual({ marketName: 'Рынок «Шыгыс»', summaryLine: 'Рынок «Шыгыс» · ряд 2', landmarkLine: null });
    expect(formatMarketLocation(place, 'kk')!.marketName).toBe('Рынок «Шыгыс»');
  });

  it('returns null when nothing about the market is filled (ordinary points stay unchanged)', () => {
    expect(formatMarketLocation(empty, 'ru')).toBeNull();
    expect(formatMarketLocation({ ...empty, pavilion: '   ', customName: '' }, 'kk')).toBeNull();
    expect(formatMarketLocation(null, 'ru')).toBeNull();
  });
});
