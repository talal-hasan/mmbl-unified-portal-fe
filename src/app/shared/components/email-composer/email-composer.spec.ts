import { ComponentFixture, TestBed } from '@angular/core/testing';

import { EmailComposer } from './email-composer';

describe('EmailComposer', () => {
  let component: EmailComposer;
  let fixture: ComponentFixture<EmailComposer>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [EmailComposer]
    })
    .compileComponents();

    fixture = TestBed.createComponent(EmailComposer);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
