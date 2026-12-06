import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Amplify } from 'aws-amplify';
import {
  fetchAuthSession,
  signIn as amplifySignIn,
  signOut as amplifySignOut,
} from 'aws-amplify/auth';
import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito';
import { sharedInMemoryStorage } from 'aws-amplify/utils';
import { AppConfigService } from './app-config.service';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly appConfig = inject(AppConfigService);
  private readonly router = inject(Router);
  private readonly signedInState = signal(false);
  readonly signedIn = this.signedInState.asReadonly();

  get enabled(): boolean {
    return this.appConfig.cognito !== null;
  }

  configure(): void {
    const cognito = this.appConfig.cognito;
    if (!cognito) {
      return;
    }

    Amplify.configure({ Auth: { Cognito: cognito } });
    cognitoUserPoolsTokenProvider.setKeyValueStorage(sharedInMemoryStorage);
  }

  async signIn(username: string, password: string): Promise<void> {
    const { isSignedIn, nextStep } = await amplifySignIn({ username, password });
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
}
