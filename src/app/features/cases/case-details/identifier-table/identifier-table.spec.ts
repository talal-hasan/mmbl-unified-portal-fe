import { ComponentFixture, TestBed } from '@angular/core/testing';

import { IdentifierTable } from './identifier-table';

describe('IdentifierTable', () => {
  let component: IdentifierTable;
  let fixture: ComponentFixture<IdentifierTable>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [IdentifierTable]
    })
    .compileComponents();

    fixture = TestBed.createComponent(IdentifierTable);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
