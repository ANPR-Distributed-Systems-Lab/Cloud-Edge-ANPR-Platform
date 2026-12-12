import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService, SignInResult } from '../../../../core/auth.service';

/** The password policy of the Cognito user pool (infrastructure/modules/cognito-user-pool). */
const PASSWORD_POLICY = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/;

/** The names of the sign-in errors of Cognito and Amplify this page tells apart. */
enum SignInError {
  NotAuthorized = 'NotAuthorizedException',
  UserNotFound = 'UserNotFoundException',
  InvalidPassword = 'InvalidPasswordException',
  LimitExceeded = 'LimitExceededException',
  TooManyRequests = 'TooManyRequestsException',
  SessionLost = 'SignInException',
  Network = 'NetworkError',
}

/** Cognito reports these as NotAuthorized too; only the text tells them from a wrong password. */
const ATTEMPTS_EXCEEDED = /attempts exceeded/i;
const TEMPORARY_PASSWORD_EXPIRED = /temporary password has expired/i;

/** Cognito locks an account for a second at first, later for up to 15 minutes, not saying which. */
const TOO_MANY_ATTEMPTS = 'Too many attempts. Wait a moment and try again.';

const passwordsMatch: ValidatorFn = (form) =>
  form.value.password === form.value.repeated ? null : { mismatch: true };

@Component({
  selector: 'app-login-page',
  imports: [ReactiveFormsModule],
  templateUrl: './login-page.html',
  styleUrl: './login-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly form = this.fb.group({
    username: ['', Validators.required],
    password: ['', Validators.required],
  });
  protected readonly newPasswordForm = this.fb.group(
    {
      password: ['', [Validators.required, Validators.pattern(PASSWORD_POLICY)]],
      repeated: [''],
    },
    { validators: passwordsMatch },
  );
  protected readonly newPasswordRequired = signal(false);
  protected readonly signingIn = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async submit(): Promise<void> {
    if (this.form.invalid || this.signingIn()) {
      this.form.markAllAsTouched();
      return;
    }

    this.signingIn.set(true);
    this.error.set(null);
    const { username, password } = this.form.getRawValue();
    try {
      const result = await this.auth.signIn(username.trim(), password);
      if (result === SignInResult.NewPasswordRequired) {
        this.newPasswordRequired.set(true);
        this.form.controls.password.reset();
        return;
      }
      await this.router.navigateByUrl(this.returnUrl());
    } catch (error) {
      this.error.set(signInMessage(error));
      this.form.controls.password.reset();
    } finally {
      this.signingIn.set(false);
    }
  }

  protected async submitNewPassword(): Promise<void> {
    if (this.newPasswordForm.invalid || this.signingIn()) {
      this.newPasswordForm.markAllAsTouched();
      return;
    }

    this.signingIn.set(true);
    this.error.set(null);
    try {
      await this.auth.confirmNewPassword(this.newPasswordForm.getRawValue().password);
      await this.router.navigateByUrl(this.returnUrl());
    } catch (error) {
      if (isSignInExpired(error)) {
        this.newPasswordRequired.set(false);
        this.error.set('Sign-in took too long. Please start again.');
      } else {
        this.error.set(signInMessage(error));
      }
      this.newPasswordForm.reset();
    } finally {
      this.signingIn.set(false);
    }
  }

  private returnUrl(): string {
    const url = this.route.snapshot.queryParamMap.get('returnUrl');
    return url?.startsWith('/') ? url : '/device';
  }
}

/** Cognito waits 3 minutes for the new password; after that the sign-in starts again. */
function isSignInExpired(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === SignInError.NotAuthorized || error.name === SignInError.SessionLost)
  );
}

function signInMessage(error: unknown): string {
  const { name, message } = error instanceof Error ? error : new Error();
  switch (name) {
    case SignInError.NotAuthorized:
    case SignInError.UserNotFound:
      if (ATTEMPTS_EXCEEDED.test(message)) {
        return TOO_MANY_ATTEMPTS;
      }
      if (TEMPORARY_PASSWORD_EXPIRED.test(message)) {
        return 'Your temporary password has expired. Ask the administrator for a new one.';
      }
      return 'Wrong username or password.';
    case SignInError.LimitExceeded:
    case SignInError.TooManyRequests:
      return TOO_MANY_ATTEMPTS;
    case SignInError.InvalidPassword:
      return 'This password was not accepted. Please choose a different one.';
    case SignInError.Network:
      return 'Cannot reach the sign-in service. Please check your internet connection.';
    default:
      return 'Sign-in failed. Please try again.';
  }
}
