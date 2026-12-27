import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FoodLogPanelComponent, foodLogEmptyMessage } from './food-log-panel.component';
import { environment } from '../environments/environment';

describe('FoodLogPanelComponent', () => {
  let fixture: ComponentFixture<FoodLogPanelComponent>;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FoodLogPanelComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    fixture = TestBed.createComponent(FoodLogPanelComponent);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.match(() => true).forEach((req) => req.flush({ success: true, metrics: {} }));
    httpMock.verify();
  });

  function render(foodState: FoodLogPanelComponent['foodState']): string {
    fixture.componentRef.setInput('food', null);
    fixture.componentRef.setInput('foodState', foodState);
    fixture.detectChanges();
    return fixture.nativeElement.textContent as string;
  }

  it('keeps the loading copy only while the food log is in flight', () => {
    expect(foodLogEmptyMessage('loading')).toBe('Fetching food log...');
    expect(render('loading')).toContain('Fetching food log...');
  });

  it('asks for a Google Health reconnect instead of hanging on the fetch placeholder', () => {
    expect(render('reconnect')).toContain('Fitbit / Google Health reconnect required');
    expect(fixture.nativeElement.textContent).not.toContain('Fetching food log...');
  });

  it('shows that no Fitbit food log is available after a failed fetch', () => {
    expect(render('unavailable')).toContain('No Fitbit food log available');
    expect(fixture.nativeElement.textContent).not.toContain('Fetching food log...');
  });

  it('still loads saved food notes for the day', () => {
    fixture.detectChanges();
    const date = new Date().toLocaleDateString('en-CA');
    httpMock.expectOne(`${environment.apiUrl}/api/daily-metrics?date=${date}`).flush({
      success: true,
      metrics: { nutrition: { foodNotes: 'oats' } },
    });
    expect(fixture.componentInstance.foodNotes()).toBe('oats');
  });
});
