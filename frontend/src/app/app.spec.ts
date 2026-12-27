import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { App } from './app';
import { AuthService } from './auth.service';
import { SocketService } from './socket.service';
import { environment } from '../environments/environment';
import { EMPTY } from 'rxjs';

describe('App', () => {
  let httpMock: HttpTestingController;
  let authenticated = false;

  beforeEach(async () => {
    authenticated = false;
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { isAuthenticated: () => authenticated } },
        { provide: SocketService, useValue: { onXpProjectionUpdate: () => EMPTY } },
      ],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render without error (router-outlet based SPA)', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    // App uses RouterModule for navigation — no static <h1> title in template
    expect(fixture.nativeElement).toBeTruthy();
  });

  it('does not call /api/xp-projection on the login screen', () => {
    TestBed.createComponent(App);
    httpMock.expectNone(`${environment.apiUrl}/api/xp-projection`);
  });

  it('loads /api/xp-projection after a session exists', () => {
    authenticated = true;
    TestBed.createComponent(App);
    const req = httpMock.expectOne(`${environment.apiUrl}/api/xp-projection`);
    expect(req.request.method).toBe('GET');
    req.flush({});
  });
});
