import {
  HttpClient,
  HttpErrorResponse,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { authInterceptor } from './auth.interceptor';
import { AuthService } from './auth.service';

describe('authInterceptor', () => {
  let client: HttpClient;
  let http: HttpTestingController;
  let accessToken: ReturnType<typeof vi.fn<(forceRefresh?: boolean) => Promise<string | null>>>;
  let body: unknown;
  let failure: HttpErrorResponse | undefined;

  beforeEach(() => {
    accessToken = vi.fn(async (forceRefresh = false) => (forceRefresh ? 'fresh' : 'old'));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { accessToken } },
      ],
    });
    client = TestBed.inject(HttpClient);
    http = TestBed.inject(HttpTestingController);
    body = undefined;
    failure = undefined;
  });

  afterEach(() => http.verify());

  /** The token comes from a promise, so the request leaves only after it resolves. */
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  async function get(url: string): Promise<void> {
    client.get(url).subscribe({
      next: (value) => (body = value),
      error: (error: HttpErrorResponse) => (failure = error),
    });
    await settle();
  }

  it('sends the access token to the API', async () => {
    await get('/api/v1/device');

    const req = http.expectOne('/api/v1/device');
    expect(req.request.headers.get('Authorization')).toBe('Bearer old');
    req.flush({ name: 'rpi-01' });
    expect(body).toEqual({ name: 'rpi-01' });
  });

  it('does not send the token anywhere else', async () => {
    await get('/config.json');

    expect(http.expectOne('/config.json').request.headers.has('Authorization')).toBe(false);
    expect(accessToken).not.toHaveBeenCalled();
  });

  it('sends no Authorization header without a token (local development)', async () => {
    accessToken.mockResolvedValue(null);
    await get('/api/v1/device');

    expect(http.expectOne('/api/v1/device').request.headers.has('Authorization')).toBe(false);
  });

  it('refreshes the token once on 401 and replays the request', async () => {
    await get('/api/v1/device');
    http.expectOne('/api/v1/device').flush({}, { status: 401, statusText: 'Unauthorized' });
    await settle();

    const replay = http.expectOne('/api/v1/device');
    expect(accessToken).toHaveBeenLastCalledWith(true);
    expect(replay.request.headers.get('Authorization')).toBe('Bearer fresh');
    replay.flush({ name: 'rpi-01' });
    expect(body).toEqual({ name: 'rpi-01' });
    expect(failure).toBeUndefined();
  });

  it('passes the 401 on when the session cannot be refreshed', async () => {
    accessToken.mockImplementation(async (forceRefresh = false) => (forceRefresh ? null : 'old'));
    await get('/api/v1/device');
    http.expectOne('/api/v1/device').flush({}, { status: 401, statusText: 'Unauthorized' });
    await settle();

    http.expectNone('/api/v1/device');
    expect(failure?.status).toBe(401);
  });

  it('replays only once: a second 401 goes to the caller', async () => {
    await get('/api/v1/device');
    http.expectOne('/api/v1/device').flush({}, { status: 401, statusText: 'Unauthorized' });
    await settle();
    http.expectOne('/api/v1/device').flush({}, { status: 401, statusText: 'Unauthorized' });
    await settle();

    http.expectNone('/api/v1/device');
    expect(failure?.status).toBe(401);
    expect(accessToken).toHaveBeenCalledTimes(2);
  });

  it('fails like a lost connection when the token cannot be refreshed before the request', async () => {
    accessToken.mockRejectedValue(new Error('A network error has occurred.'));
    await get('/api/v1/device');

    http.expectNone('/api/v1/device');
    expect(failure).toBeInstanceOf(HttpErrorResponse);
    expect(failure?.status).toBe(0);
  });

  it('fails like a lost connection when the refresh after a 401 does not get through', async () => {
    accessToken.mockImplementation(async (forceRefresh = false) => {
      if (forceRefresh) {
        throw new Error('A network error has occurred.');
      }
      return 'old';
    });
    await get('/api/v1/device');
    http.expectOne('/api/v1/device').flush({}, { status: 401, statusText: 'Unauthorized' });
    await settle();

    http.expectNone('/api/v1/device');
    expect(failure).toBeInstanceOf(HttpErrorResponse);
    expect(failure?.status).toBe(0);
  });

  it('does not refresh on other errors', async () => {
    await get('/api/v1/device');
    http.expectOne('/api/v1/device').flush({}, { status: 403, statusText: 'Forbidden' });
    await settle();

    expect(failure?.status).toBe(403);
    expect(accessToken).toHaveBeenCalledTimes(1);
  });
});
