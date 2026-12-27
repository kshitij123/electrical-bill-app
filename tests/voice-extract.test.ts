import { describe, expect, it } from 'vitest';
import {
  cleanCustomerName, cleanCustomerPhone, extractCustomerName, isSpokenPhonePhrase, spokenPhoneDigits,
} from '../src/voice/types';

describe('spokenPhoneDigits', () => {
  it('converts English digit-words, incl. "double <digit>" = digit twice', () => {
    expect(spokenPhoneDigits('phone number hai nine seven one seven one two double eight six eight'))
      .toBe('9717128868');
    expect(spokenPhoneDigits('call on nine eight seven six five four three two one zero'))
      .toBe('9876543210');
  });

  it('converts Hinglish digit-words', () => {
    expect(spokenPhoneDigits('number hai nau saat aath chhah paanch chaar teen do ek shunya'))
      .toBe('9786543210');
  });

  it('accepts grouped numeric tokens mixed with digit-words', () => {
    expect(spokenPhoneDigits('phone 98123 four five six seven eight')).toBe('9812345678');
    expect(spokenPhoneDigits('9812345678')).toBe('9812345678');
  });

  it('returns null for short quantity runs (<7 digits) — quantities are not phones', () => {
    expect(spokenPhoneDigits('anchor switch do tube light chaar')).toBeNull();
    expect(spokenPhoneDigits('fan ek piece')).toBeNull();
    expect(spokenPhoneDigits('')).toBeNull();
  });

  it('picks the longest run when item quantities surround the phone', () => {
    const t = 'teen piece switch lo aur phone hai nine eight seven six five four three two one aur fan do';
    expect(spokenPhoneDigits(t)).toBe('987654321');
  });
});

describe('isSpokenPhonePhrase', () => {
  it('true only when every token is a digit-word / digit / double', () => {
    expect(isSpokenPhonePhrase('nine seven one seven one two double eight six eight')).toBe(true);
    expect(isSpokenPhonePhrase('98123 45678')).toBe(true);
    expect(isSpokenPhonePhrase('phone nine seven')).toBe(false);
    expect(isSpokenPhonePhrase('anchor switch do')).toBe(false);
    expect(isSpokenPhonePhrase('nine seven')).toBe(false); // too short to be a phone phrase
  });
});

describe('cleanCustomerPhone', () => {
  it('converts digit-words and strips everything but digits/+', () => {
    expect(cleanCustomerPhone('nine eight one two three four five six seven eight')).toBe('9812345678');
    expect(cleanCustomerPhone('+91 98123-45678')).toBe('+919812345678');
    expect(cleanCustomerPhone(9812345678)).toBe('9812345678');
  });

  it('rejects short or non-phone input', () => {
    expect(cleanCustomerPhone('123')).toBeNull();
    expect(cleanCustomerPhone('abc')).toBeNull();
    expect(cleanCustomerPhone(null)).toBeNull();
    expect(cleanCustomerPhone(undefined)).toBeNull();
    expect(cleanCustomerPhone({})).toBeNull();
  });
});

describe('cleanCustomerName', () => {
  it('trims, collapses whitespace, strips surrounding quotes, caps at 60 chars', () => {
    expect(cleanCustomerName('  "Ramesh   Kumar" ')).toBe('Ramesh Kumar');
    expect(cleanCustomerName('x'.repeat(80))?.length).toBe(60);
    expect(cleanCustomerName('   ')).toBeNull();
    expect(cleanCustomerName(42)).toBeNull();
  });
});

describe('extractCustomerName', () => {
  it('all common phrasings', () => {
    expect(extractCustomerName('Customer ka naam hai Lakshman Garhwala aur phone hai 98')).toBe('Lakshman Garhwala');
    expect(extractCustomerName('naam hai Suresh Kumar, do switch add karo')).toBe('Suresh Kumar');
    expect(extractCustomerName('bill Ramesh ke naam par banao, teen fan')).toBe('Ramesh');
    expect(extractCustomerName('Ramesh ke liye do switch add karo')).toBe('Ramesh');
    expect(extractCustomerName('customer name is Priya Sharma aur ek fan')).toBe('Priya Sharma');
  });

  it('returns null when no person is named — never invents', () => {
    expect(extractCustomerName('Anchor ka switch do, tube light chaar')).toBeNull();
    expect(extractCustomerName('do switch add karo')).toBeNull();
    expect(extractCustomerName('')).toBeNull();
  });

  it('rejects item phrases as names', () => {
    expect(extractCustomerName('Anchor ke liye switch do')).toBeNull();
  });
});
