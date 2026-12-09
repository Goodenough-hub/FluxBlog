import { expect, test } from "@playwright/test";

test("登录标记失效时停留在登录页", async ({ baseURL, context, page }) => {
  await context.addCookies([
    { name: "fluxblog_session", value: "1", url: new URL("/", baseURL).href },
  ]);
  await page.route("**/api/v1/blog/auth/me", route =>
    route.fulfill({ status: 401 })
  );
  await page.route("**/api/v1/blog/auth/refresh", route =>
    route.fulfill({ status: 401 })
  );
  const loginUrl = new URL("login/?next=%2Fblog%2Freports%2F", baseURL);

  await page.goto(loginUrl.href);

  await expect.poll(async () => {
    const cookies = await context.cookies(loginUrl.href);
    return cookies.some(cookie => cookie.name === "fluxblog_session");
  }).toBe(false);
  await expect(page).toHaveURL(loginUrl.href);
  await expect(page.locator("#login-form")).toBeVisible();
});

test("无效的登录回跳地址仍可正常提交表单", async ({ page }) => {
  await page.route("**/api/v1/blog/auth/login", route =>
    route.fulfill({ status: 401 })
  );

  await page.goto("login/?next=%2F%2F");
  await page.getByPlaceholder("用户名").fill("test-user");
  await page.getByPlaceholder("密码").fill("test-password");
  await page.getByRole("button", { name: "登录", exact: true }).click();

  await expect(page.locator("#login-error")).toBeVisible();
  await expect(page).toHaveURL(/\/login\/\?next=%2F%2F$/);
});
