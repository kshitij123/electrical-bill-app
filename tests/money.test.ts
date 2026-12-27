import { describe, expect, it } from 'vitest';
import { amountInWords, formatAmount, formatINR } from '../src/core/money';

describe('formatINR', () => {
  it('formats zero, paise-only and exact rupees', () => {
    expect(formatINR(0)).toBe('₹0.00');
    expect(formatINR(5)).toBe('₹0.05');
    expect(formatINR(100)).toBe('₹1.00');
    expect(formatINR(999)).toBe('₹9.99');
  });

  it('uses Indian grouping (thousand, lakh, crore)', () => {
    expect(formatINR(100000)).toBe('₹1,000.00');
    expect(formatINR(10000000)).toBe('₹1,00,000.00');
    expect(formatINR(123456789)).toBe('₹12,34,567.89');
    expect(formatINR(1000000000)).toBe('₹1,00,00,000.00');
  });

  it('signs negatives and rounds fractional paise to integer paise', () => {
    expect(formatINR(-25050)).toBe('-₹250.50');
    expect(formatINR(100.4)).toBe('₹1.00');
    expect(formatINR(100.6)).toBe('₹1.01');
    expect(formatINR(-99)).toBe('-₹0.99');
  });
});

describe('formatAmount (receipt amounts, no ₹ symbol)', () => {
  it('formats with Indian grouping and two decimals', () => {
    expect(formatAmount(0)).toBe('0.00');
    expect(formatAmount(153000)).toBe('1,530.00');
    expect(formatAmount(10000000)).toBe('1,00,000.00');
  });
});

describe('amountInWords (Indian system)', () => {
  it('zero and small numbers', () => {
    expect(amountInWords(0)).toBe('Zero');
    expect(amountInWords(100)).toBe('One');
    expect(amountInWords(1100)).toBe('Eleven');
    expect(amountInWords(2100)).toBe('Twenty One');
    expect(amountInWords(11500)).toBe('One Hundred Fifteen');
  });

  it('paise part is appended only when non-zero', () => {
    expect(amountInWords(153050)).toBe('One Thousand Five Hundred Thirty and Fifty Paise');
    expect(amountInWords(105)).toBe('One and Five Paise');
    expect(amountInWords(153000)).not.toContain('Paise');
  });

  it('thousand / lakh / crore scales', () => {
    expect(amountInWords(100000)).toBe('One Thousand');
    expect(amountInWords(10000000)).toBe('One Lakh');
    expect(amountInWords(1234567800)).toBe('One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight');
    expect(amountInWords(10000000000)).toBe('Ten Crore');
  });

  it('negative input speaks the absolute value', () => {
    expect(amountInWords(-153000)).toBe('One Thousand Five Hundred Thirty');
  });
});
