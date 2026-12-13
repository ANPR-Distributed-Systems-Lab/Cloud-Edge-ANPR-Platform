import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Amplify } from 'aws-amplify';
import { confirmSignIn, fetchAuthSession, signIn, signOut } from 'aws-amplify/auth';
import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito';
import { sessionStorage as amplifySessionStorage } from 'aws-amplify/utils';
import { AppConfigService, CognitoConfig } from './app-config.service';
import { AuthService, SignInResult } from './auth.service';

vi.mock('aws-amplify', () => ({ Amplify: { configure: vi.fn() } }));
vi.mock('aws-amplify/auth', () => ({
  confirmSignIn: vi.fn(),
  fetchAuthSession: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('aws-amplify/auth/cognito', () => ({
  cognitoUserPoolsTokenProvider: { setKeyValueStorage: vi.fn() },
}));

describe('AuthService', () => {
  const ids: CognitoConfig = { userPoolId: 'eu-central-1_abc', userPoolClientId: 'client-1' };
  let auth: AuthService;
  let router: Router;

  function setUp(cognito: CognitoConfig | null): void {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AppConfigService, useValue: { cognito } }],
    });
    auth = TestBed.inject(AuthService);
    router = TestBed.inject(Router);
  }

  describe('without Cognito (local development)', () => {
    beforeEach(() => setUp(null));

    it('is disabled and neither configures Amplify nor looks for a session', async () => {
      await auth.configure();

      expect(auth.enabled).toBe(false);
      expect(Amplify.configure).not.toHaveBeenCalled();
      expect(fetchAuthSession).not.toHaveBeenCalled();
    });

    it('has no token and does not ask Cognito for one', async () => {
      expect(await auth.accessToken()).toBeNull();
      expect(fetchAuthSession).not.toHaveBeenCalled();
    });
  });

  describe('with Cognito', () => {
    beforeEach(() => setUp(ids));

    it('keeps the tokens in the session storage of the tab, set after configure because configure resets the storage', async () => {
      vi.mocked(fetchAuthSession).mockResolvedValue({});
      await auth.configure();

      expect(Amplify.configure).toHaveBeenCalledWith({ Auth: { Cognito: ids } });
      expect(cognitoUserPoolsTokenProvider.setKeyValueStorage).toHaveBeenCalledWith(
        amplifySessionStorage,
      );
      const configured = vi.mocked(Amplify.configure).mock.invocationCallOrder[0];
      const storageSet = vi.mocked(cognitoUserPoolsTokenProvider.setKeyValueStorage).mock
        .invocationCallOrder[0];
      expect(storageSet).toBeGreaterThan(configured);
    });

    it('starts signed in when the tab still holds a session, as after a page reload', async () => {
      vi.mocked(fetchAuthSession).mockResolvedValue({
        tokens: { accessToken: { toString: () => 'access-1', payload: {} } },
      });

      await auth.configure();

      expect(auth.signedIn()).toBe(true);
      // The session is read after the storage is set, or Amplify would look in the wrong place.
      const storageSet = vi.mocked(cognitoUserPoolsTokenProvider.setKeyValueStorage).mock
        .invocationCallOrder[0];
      const sessionRead = vi.mocked(fetchAuthSession).mock.invocationCallOrder[0];
      expect(sessionRead).toBeGreaterThan(storageSet);
    });

    it('starts signed out when the tab holds no session', async () => {
      vi.mocked(fetchAuthSession).mockResolvedValue({});

      await auth.configure();

      expect(auth.signedIn()).toBe(false);
    });

    it('starts signed out when the session cannot be checked', async () => {
      vi.mocked(fetchAuthSession).mockRejectedValue(new Error('NetworkError'));

      await expect(auth.configure()).resolves.toBeUndefined();

      expect(auth.signedIn()).toBe(false);
    });

    it('is signed in after a completed sign-in and signed out after sign-out', async () => {
      vi.mocked(signIn).mockResolvedValue({
        isSignedIn: true,
        nextStep: { signInStep: 'DONE' },
      });

      expect(await auth.signIn('anna', 'secret')).toBe(SignInResult.Done);
      expect(signIn).toHaveBeenCalledWith({ username: 'anna', password: 'secret' });
      expect(auth.signedIn()).toBe(true);

      await auth.signOut();
      expect(signOut).toHaveBeenCalled();
      expect(auth.signedIn()).toBe(false);
    });

    it('ends the session the tab still holds and signs in again, as after a reload without a connection', async () => {
      const alreadySignedIn = new Error('There is already a signed in user.');
      alreadySignedIn.name = 'UserAlreadyAuthenticatedException';
      vi.mocked(signIn)
        .mockRejectedValueOnce(alreadySignedIn)
        .mockResolvedValueOnce({ isSignedIn: true, nextStep: { signInStep: 'DONE' } });

      await auth.signIn('anna', 'secret');

      expect(signOut).toHaveBeenCalledTimes(1);
      expect(signIn).toHaveBeenCalledTimes(2);
      expect(auth.signedIn()).toBe(true);
    });

    it('does not try again after any other sign-in error', async () => {
      const wrongPassword = new Error('Incorrect username or password.');
      wrongPassword.name = 'NotAuthorizedException';
      vi.mocked(signIn).mockRejectedValueOnce(wrongPassword);

      await expect(auth.signIn('anna', 'wrong')).rejects.toBe(wrongPassword);

      expect(signIn).toHaveBeenCalledTimes(1);
      expect(signOut).not.toHaveBeenCalled();
      expect(auth.signedIn()).toBe(false);
    });

    it('stays signed out when Cognito asks for a step the app does not support', async () => {
      vi.mocked(signIn).mockResolvedValue({
        isSignedIn: false,
        nextStep: { signInStep: 'CONFIRM_SIGN_IN_WITH_SMS_CODE' },
      });

      await expect(auth.signIn('anna', 'secret')).rejects.toThrow(
        'Sign-in needs a further step: CONFIRM_SIGN_IN_WITH_SMS_CODE.',
      );
      expect(auth.signedIn()).toBe(false);
    });

    it('is signed in only after a temporary password is replaced with a new one', async () => {
      vi.mocked(signIn).mockResolvedValue({
        isSignedIn: false,
        nextStep: { signInStep: 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED' },
      });
      vi.mocked(confirmSignIn).mockResolvedValue({
        isSignedIn: true,
        nextStep: { signInStep: 'DONE' },
      });

      expect(await auth.signIn('anna', 'temporary')).toBe(SignInResult.NewPasswordRequired);
      expect(auth.signedIn()).toBe(false);

      await auth.confirmNewPassword('My-new-password-1');
      expect(confirmSignIn).toHaveBeenCalledWith({ challengeResponse: 'My-new-password-1' });
      expect(auth.signedIn()).toBe(true);
    });

    it('stays signed out when Cognito refuses the new password', async () => {
      const refused = new Error('Password does not conform to policy.');
      vi.mocked(confirmSignIn).mockRejectedValue(refused);

      await expect(auth.confirmNewPassword('My-new-password-1')).rejects.toBe(refused);
      expect(auth.signedIn()).toBe(false);
    });

    it('returns the access token and passes on a forced refresh', async () => {
      vi.mocked(fetchAuthSession).mockResolvedValue({
        tokens: { accessToken: { toString: () => 'access-1', payload: {} } },
      });

      expect(await auth.accessToken(true)).toBe('access-1');
      expect(fetchAuthSession).toHaveBeenCalledWith({ forceRefresh: true });
    });

    it('sends the user to sign-in, back to the same page, when the session has ended', async () => {
      vi.mocked(signIn).mockResolvedValue({ isSignedIn: true, nextStep: { signInStep: 'DONE' } });
      await auth.signIn('anna', 'secret');
      vi.mocked(fetchAuthSession).mockResolvedValue({});
      vi.spyOn(router, 'url', 'get').mockReturnValue('/device/history');
      const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

      expect(await auth.accessToken()).toBeNull();

      expect(auth.signedIn()).toBe(false);
      expect(navigate).toHaveBeenCalledWith(['/login'], {
        queryParams: { returnUrl: '/device/history' },
      });
    });

    it('does not navigate when nobody was signed in', async () => {
      vi.mocked(fetchAuthSession).mockResolvedValue({});
      const navigate = vi.spyOn(router, 'navigate');

      expect(await auth.accessToken()).toBeNull();
      expect(navigate).not.toHaveBeenCalled();
    });
  });
});
