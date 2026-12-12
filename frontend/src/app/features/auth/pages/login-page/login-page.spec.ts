import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { AuthService, SignInResult } from '../../../../core/auth.service';
import { LoginPage } from './login-page';

const NEW_PASSWORD = 'My-new-password-1';

describe('LoginPage', () => {
  let fixture: ComponentFixture<LoginPage>;
  let page: HTMLElement;
  let signIn: ReturnType<typeof vi.fn<AuthService['signIn']>>;
  let confirmNewPassword: ReturnType<typeof vi.fn<AuthService['confirmNewPassword']>>;
  let navigateByUrl: ReturnType<typeof vi.spyOn>;

  async function setUp(returnUrl: string | null = null): Promise<void> {
    signIn = vi.fn(async () => SignInResult.Done);
    confirmNewPassword = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { signIn, confirmNewPassword } },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: convertToParamMap(returnUrl ? { returnUrl } : {}) },
          },
        },
      ],
    });
    navigateByUrl = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    fixture = TestBed.createComponent(LoginPage);
    page = fixture.nativeElement;
    await render();
  }

  /** submit() is async and not tracked by Angular, so let it finish before rendering. */
  async function render(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function input(id: string): HTMLInputElement {
    return page.querySelector(`#${id}`) as HTMLInputElement;
  }

  function type(id: string, value: string): void {
    input(id).value = value;
    input(id).dispatchEvent(new Event('input'));
  }

  async function submit(): Promise<void> {
    (page.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await render();
  }

  function errorNamed(name: string, message = 'x'): Error {
    return Object.assign(new Error(message), { name });
  }

  function title(): string | undefined {
    return page.querySelector('h1')?.textContent?.trim();
  }

  function alerts(): (string | undefined)[] {
    return [...page.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent?.trim());
  }

  /** Signs in with a temporary password, so the page asks for a new one. */
  async function reachNewPassword(returnUrl: string | null = null): Promise<void> {
    await setUp(returnUrl);
    signIn.mockResolvedValue(SignInResult.NewPasswordRequired);
    type('username', 'anna');
    type('password', 'temporary');
    await submit();
  }

  async function submitNewPassword(password: string, repeated: string): Promise<void> {
    type('new-password', password);
    type('repeated-password', repeated);
    await submit();
  }

  it('asks for both fields and does not sign in with an empty form', async () => {
    await setUp();

    await submit();

    expect(page.querySelector('#username-error')?.textContent).toContain('Enter your username.');
    expect(page.querySelector('#password-error')?.textContent).toContain('Enter your password.');
    expect(input('username').getAttribute('aria-invalid')).toBe('true');
    expect(signIn).not.toHaveBeenCalled();
  });

  it('signs in with the trimmed username and goes back to the remembered page', async () => {
    await setUp('/device/history');
    type('username', '  anna ');
    type('password', ' secret ');

    await submit();

    expect(signIn).toHaveBeenCalledWith('anna', ' secret ');
    expect(navigateByUrl).toHaveBeenCalledWith('/device/history');
  });

  it.each([null, 'https://example.com'])(
    'goes to the device page when the return address is %s',
    async (returnUrl) => {
      await setUp(returnUrl);
      type('username', 'anna');
      type('password', 'secret');

      await submit();

      expect(navigateByUrl).toHaveBeenCalledWith('/device');
    },
  );

  it.each([
    ['NotAuthorizedException', 'Incorrect username or password.', 'Wrong username or password.'],
    ['UserNotFoundException', 'x', 'Wrong username or password.'],
    [
      'NotAuthorizedException',
      'Password attempts exceeded',
      'Too many attempts. Wait a few minutes and try again.',
    ],
    ['TooManyRequestsException', 'x', 'Too many attempts. Wait a few minutes and try again.'],
    ['LimitExceededException', 'x', 'Too many attempts. Wait a few minutes and try again.'],
    [
      'NotAuthorizedException',
      'Temporary password has expired and must be reset by an administrator.',
      'Your temporary password has expired. Ask the administrator for a new one.',
    ],
    [
      'NetworkError',
      'x',
      'Cannot reach the sign-in service. Please check your internet connection.',
    ],
    ['SomethingElse', 'x', 'Sign-in failed. Please try again.'],
  ])('tells about %s (%s) once and clears the password', async (name, cause, message) => {
    await setUp();
    signIn.mockRejectedValue(errorNamed(name, cause));
    type('username', 'anna');
    type('password', 'wrong');

    await submit();

    expect(alerts()).toEqual([message]);
    expect(input('password').value).toBe('');
    expect(input('username').value).toBe('anna');
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect((page.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('asks for a new password after a temporary one and then goes back to the remembered page', async () => {
    await reachNewPassword('/live-feed');

    expect(title()).toBe('New password');
    expect(navigateByUrl).not.toHaveBeenCalled();

    await submitNewPassword(NEW_PASSWORD, NEW_PASSWORD);

    expect(confirmNewPassword).toHaveBeenCalledWith(NEW_PASSWORD);
    expect(navigateByUrl).toHaveBeenCalledWith('/live-feed');
  });

  it.each([
    ['too short', 'Short-1'],
    ['without a small letter', 'MY-NEW-PASSWORD-1'],
    ['without a capital letter', 'my-new-password-1'],
    ['without a digit', 'My-new-password'],
    ['without a symbol', 'MyNewPassword1'],
  ])('does not send a new password %s', async (_rule, password) => {
    await reachNewPassword();

    await submitNewPassword(password, password);

    expect(page.querySelector('#new-password-error')?.textContent).toContain(
      'Use at least 12 characters',
    );
    expect(confirmNewPassword).not.toHaveBeenCalled();
  });

  it('does not send a new password that was repeated differently', async () => {
    await reachNewPassword();

    await submitNewPassword(NEW_PASSWORD, 'My-new-password-2');

    expect(page.querySelector('#repeated-password-error')?.textContent).toContain(
      'The passwords are not the same.',
    );
    expect(confirmNewPassword).not.toHaveBeenCalled();
  });

  it('lets the user choose another password when Cognito refuses the new one', async () => {
    await reachNewPassword();
    confirmNewPassword.mockRejectedValue(errorNamed('InvalidPasswordException'));

    await submitNewPassword(NEW_PASSWORD, NEW_PASSWORD);

    expect(title()).toBe('New password');
    expect(alerts()).toEqual(['This password was not accepted. Please choose a different one.']);
    expect(input('new-password').value).toBe('');
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it.each(['NotAuthorizedException', 'SignInException'])(
    'starts again, without the old passwords, when the sign-in expired (%s)',
    async (name) => {
      await reachNewPassword();
      confirmNewPassword.mockRejectedValue(errorNamed(name));

      await submitNewPassword(NEW_PASSWORD, NEW_PASSWORD);

      expect(title()).toBe('Sign in');
      expect(alerts()).toEqual(['Sign-in took too long. Please start again.']);
      expect(input('username').value).toBe('anna');
      expect(input('password').value).toBe('');
    },
  );

  it('tells whom to ask about a forgotten password', async () => {
    await setUp();

    expect(page.textContent).toContain('Forgot your password? Ask the administrator to reset it.');
  });
});
