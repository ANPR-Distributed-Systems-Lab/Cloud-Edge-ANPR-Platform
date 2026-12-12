import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Amplify } from 'aws-amplify';
import {
  confirmSignIn as amplifyConfirmSignIn,
  fetchAuthSession,
  signIn as amplifySignIn,
  SignInOutput,
  signOut as amplifySignOut,
} from 'aws-amplify/auth';
import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito';
import { AppConfigService } from './app-config.service';
import { sessionStorage as amplifySessionStorage } from 'aws-amplify/utils';

/** The name of the error Amplify throws when the tab still holds the tokens of a session. */
const ALREADY_SIGNED_IN_ERROR = 'UserAlreadyAuthenticatedException';

const NEW_PASSWORD_STEP = 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED';

export enum SignInResult {
  Done,
  NewPasswordRequired,
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly appConfig = inject(AppConfigService);
  private readonly router = inject(Router);
  private readonly signedInState = signal(false);
  readonly signedIn = this.signedInState.asReadonly();

  get enabled(): boolean {
    return this.appConfig.cognito !== null;
  }

  async configure(): Promise<void> {
    const cognito = this.appConfig.cognito;
    if (!cognito) {
      return;
    }

    Amplify.configure({ Auth: { Cognito: cognito } });
    // After configure, which resets the storage. The tokens live in the session storage of the tab:
    // a page reload keeps the user signed in, closing the tab signs them out.
    cognitoUserPoolsTokenProvider.setKeyValueStorage(amplifySessionStorage);
    // Before the router starts (app.config.ts waits for this), so a reload does not land on /login.
    this.signedInState.set(await this.hasSession());
  }

  async signIn(username: string, password: string): Promise<SignInResult> {
    const { isSignedIn, nextStep } = await this.startSignIn(username, password);
    if (nextStep.signInStep === NEW_PASSWORD_STEP) {
      return SignInResult.NewPasswordRequired;
    }
    if (!isSignedIn) {
      throw new Error(`Sign-in needs a further step: ${nextStep.signInStep}.`);
    }
    this.signedInState.set(true);
    return SignInResult.Done;
  }

  async confirmNewPassword(newPassword: string): Promise<void> {
    const { isSignedIn, nextStep } = await amplifyConfirmSignIn({ challengeResponse: newPassword });
    if (!isSignedIn) {
      throw new Error(`Sign-in needs a further step: ${nextStep.signInStep}.`);
    }
    this.signedInState.set(true);
  }

  async signOut(): Promise<void> {
    await amplifySignOut();
    this.signedInState.set(false);
  }

  async accessToken(forceRefresh = false): Promise<string | null> {
    if (!this.appConfig.cognito) {
      return null;
    }

    const { tokens } = await fetchAuthSession({ forceRefresh });
    if (!tokens) {
      // The session ended while a page was open: refreshing failed, so the user must sign in again.
      if (this.signedInState()) {
        this.signedInState.set(false);
        void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
      }
      return null;
    }
    return tokens.accessToken.toString();
  }

  /**
   * After a reload without a connection the user is on /login, but the tab still holds the tokens
   * (see hasSession), and Amplify refuses a new sign-in. The old session is ended first then.
   */
  private async startSignIn(username: string, password: string): Promise<SignInOutput> {
    try {
      return await amplifySignIn({ username, password });
    } catch (error) {
      if (!(error instanceof Error) || error.name !== ALREADY_SIGNED_IN_ERROR) {
        throw error;
      }
      await amplifySignOut();
      return amplifySignIn({ username, password });
    }
  }

  /**
   * Whether the tab holds a session. Amplify refreshes an expired access token on the way. Any
   * failure, such as no connection during that refresh, counts as signed out: an error here would
   * stop the app from starting at all.
   */
  private async hasSession(): Promise<boolean> {
    try {
      const { tokens } = await fetchAuthSession();
      return tokens !== undefined;
    } catch {
      return false;
    }
  }
}
