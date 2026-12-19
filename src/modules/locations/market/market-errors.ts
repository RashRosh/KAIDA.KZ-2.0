export class MarketNotFoundError extends Error {
  readonly code = 'MARKET_NOT_FOUND' as const;

  constructor() {
    super('Рынок не найден в справочнике KAIDA.');
    this.name = 'MarketNotFoundError';
  }
}
