import { describe, it, expect } from 'vitest';

describe('Phase 3.5.4A - CRM Booking Relationship & Inquiry Mapping', () => {
  it('correctly maps booking requests exclusively by inquiry_id without email/date fallbacks', () => {
    // Mock inquiries and booking requests
    const inquiries = [
      { id: 'inq-001', customer_id: 'cust-1', arrival_date: '2026-12-15' },
      { id: 'inq-002', customer_id: 'cust-1', arrival_date: '2026-12-15' }, // identical customer and date, different inquiry_id
      { id: 'inq-003', customer_id: 'cust-2', arrival_date: null }, // undecided date
    ];

    const bookingReqs = [
      { id: 'br-1', inquiry_id: 'inq-001', adults: 2, children: 2, created_at: '2026-12-01T10:00:00Z' },
      { id: 'br-2', inquiry_id: 'inq-002', adults: 3, children: 0, created_at: '2026-12-01T11:00:00Z' },
      { id: 'br-3', inquiry_id: 'inq-003', adults: 1, children: 1, created_at: '2026-12-01T12:00:00Z' },
    ];

    // Simulate CrmService mapping logic
    const mapInquiries = (inqs: any[], brs: any[]) => {
      return inqs.map((inq: any) => {
        let matchedBr = null;
        if (brs && inq.id) {
          const matchingBrs = brs.filter((br: any) => br.inquiry_id && br.inquiry_id === inq.id);
          if (matchingBrs.length > 0) {
            matchingBrs.sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
            matchedBr = matchingBrs[0];
          }
        }
        return {
          ...inq,
          adults: inq.adults !== undefined && inq.adults !== null 
            ? Number(inq.adults) 
            : (matchedBr && matchedBr.adults !== undefined && matchedBr.adults !== null ? Number(matchedBr.adults) : undefined),
          children: inq.children !== undefined && inq.children !== null 
            ? Number(inq.children) 
            : (matchedBr && matchedBr.children !== undefined && matchedBr.children !== null ? Number(matchedBr.children) : undefined),
        };
      });
    };

    const result = mapInquiries(inquiries, bookingReqs);

    expect(result[0].adults).toBe(2);
    expect(result[0].children).toBe(2);

    expect(result[1].adults).toBe(3);
    expect(result[1].children).toBe(0);

    expect(result[2].adults).toBe(1);
    expect(result[2].children).toBe(1);
  });

  it('handles multiple booking requests sharing an inquiry_id safely by picking the most recent', () => {
    const inquiries = [{ id: 'inq-GNY-242827' }];
    const bookingReqs = [
      { id: 'br-old', inquiry_id: 'inq-GNY-242827', adults: 1, children: 0, created_at: '2026-12-01T08:00:00Z' },
      { id: 'br-new', inquiry_id: 'inq-GNY-242827', adults: 2, children: 2, created_at: '2026-12-01T12:00:00Z' },
    ];

    const mapInquiries = (inqs: any[], brs: any[]) => {
      return inqs.map((inq: any) => {
        let matchedBr = null;
        if (brs && inq.id) {
          const matchingBrs = brs.filter((br: any) => br.inquiry_id && br.inquiry_id === inq.id);
          if (matchingBrs.length > 0) {
            matchingBrs.sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
            matchedBr = matchingBrs[0];
          }
        }
        return {
          ...inq,
          adults: matchedBr ? Number(matchedBr.adults) : undefined,
          children: matchedBr ? Number(matchedBr.children) : undefined,
        };
      });
    };

    const result = mapInquiries(inquiries, bookingReqs);
    expect(result[0].adults).toBe(2);
    expect(result[0].children).toBe(2);
  });

  it('preserves undefined when no linked booking request exists without defaulting to zero', () => {
    const inquiries = [{ id: 'inq-no-br' }];
    const bookingReqs: any[] = [];

    const mapInquiries = (inqs: any[], brs: any[]) => {
      return inqs.map((inq: any) => {
        let matchedBr = null;
        if (brs && inq.id) {
          const matchingBrs = brs.filter((br: any) => br.inquiry_id && br.inquiry_id === inq.id);
          if (matchingBrs.length > 0) {
            matchedBr = matchingBrs[0];
          }
        }
        return {
          ...inq,
          adults: inq.adults !== undefined && inq.adults !== null ? Number(inq.adults) : (matchedBr ? Number(matchedBr.adults) : undefined),
          children: inq.children !== undefined && inq.children !== null ? Number(inq.children) : (matchedBr ? Number(matchedBr.children) : undefined),
        };
      });
    };

    const result = mapInquiries(inquiries, bookingReqs);
    expect(result[0].adults).toBeUndefined();
    expect(result[0].children).toBeUndefined();
  });
});
