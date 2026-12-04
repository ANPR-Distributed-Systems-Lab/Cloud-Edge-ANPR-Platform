import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { AuthService } from '../../../../core/auth.service';
import { LoginPage } from './login-page';

describe('LoginPage', () => {
  let fixture: ComponentFixture<LoginPage>;
  let page: HTMLElement;
  let signIn: ReturnType<typeof vi.fn<(username: string, password: string) => Promise<void>>>;
  let navigateByUrl: ReturnType<typeof vi.spyOn>;

  async function setUp(returnUrl: string | null = null): Promise<void> {
    signIn = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { signIn } },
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

  function failWith(name: string): void {
    const error = new Error('x');
    error.name = name;
    signIn.mockRejectedValue(error);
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
    ['NotAuthorizedException', 'Wrong username or password.'],
    ['UserNotFoundException', 'Wrong username or password.'],
    ['NetworkError', 'Cannot reach the sign-in service. Please check your internet connection.'],
    ['SomethingElse', 'Sign-in failed. Please try again.'],
  ])('tells about %s once and clears the password', async (name, message) => {
    await setUp();
    failWith(name);
    type('username', 'anna');
    type('password', 'wrong');

    await submit();

    const alerts = page.querySelectorAll('[role="alert"]');
    expect(alerts.length).toBe(1);
    expect(alerts[0].textContent?.trim()).toBe(message);
    expect(input('password').value).toBe('');
    expect(input('username').value).toBe('anna');
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect((page.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(false);
  });
});
