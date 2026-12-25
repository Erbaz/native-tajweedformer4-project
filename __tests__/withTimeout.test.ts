import { withTimeout } from '../src/features/recitation/withTimeout';

describe('withTimeout', () => {
  test('passes through a resolved value', async () => {
    await expect(
      withTimeout(Promise.resolve('ok'), 5_000, 'too slow'),
    ).resolves.toBe('ok');
  });

  test('rejects with the underlying error, not the timeout message', async () => {
    await expect(
      withTimeout(Promise.reject(new Error('native error')), 5_000, 'too slow'),
    ).rejects.toThrow('native error');
  });

  test('rejects with the timeout message when the promise never settles', async () => {
    jest.useFakeTimers();
    try {
      const pending = withTimeout(new Promise<string>(() => {}), 5_000, 'too slow');
      jest.advanceTimersByTime(5_000);
      await expect(pending).rejects.toThrow('too slow');
    } finally {
      jest.useRealTimers();
    }
  });

  test('does not reject after the value already arrived', async () => {
    jest.useFakeTimers();
    try {
      const pending = withTimeout(Promise.resolve('fast'), 5_000, 'too slow');
      await pending;
      jest.advanceTimersByTime(10_000);
    } finally {
      jest.useRealTimers();
    }
  });
});
