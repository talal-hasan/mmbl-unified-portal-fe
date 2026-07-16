import { ComponentFixture, TestBed } from '@angular/core/testing';

import { DraftDetail } from './draft-detail';

describe('DraftDetail', () => {
  let component: DraftDetail;
  let fixture: ComponentFixture<DraftDetail>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DraftDetail]
    })
    .compileComponents();

    fixture = TestBed.createComponent(DraftDetail);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
