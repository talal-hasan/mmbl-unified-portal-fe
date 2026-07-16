import { TestBed } from '@angular/core/testing';

import { IdentifierParserService } from './identifier-parser.service';

describe('IdentifierParserService', () => {
  let service: IdentifierParserService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(IdentifierParserService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});
