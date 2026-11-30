// Share the regression check scripts' waits

// Wait until a check in the test process is true, and fail with what it waited for after the time limit
export async function Until(check, what, timeout = 10000) {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out after ${timeout} ms waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// Wait until a function run in the page returns a truthy value, and fail with what it waited for after the time limit
export async function UntilInPage(page, check, arg, what, timeout = 15000) {
  try {
    return await page.waitForFunction(check, arg, { timeout });
  } catch (error) {
    throw new Error(`timed out after ${timeout} ms waiting for ${what}`, { cause: error });
  }
}

// Wait out a length of time the app requires a state to last, such as the shortest recording it transcribes
export const HoldFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
