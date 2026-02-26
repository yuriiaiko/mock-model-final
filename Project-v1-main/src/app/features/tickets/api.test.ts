import { describe, expect, it, vi, afterEach } from 'vitest';
import { ManagerTicketsAPI } from './api';
import { TicketsAPI as ODataTicketsAPI } from '../../services/odataClient';
import { Ticket } from '../../types/entities';

const makeTicket = (overrides: Partial<Ticket> = {}): Ticket => ({
  id: 't-1',
  ticketCode: 'TK-2026-0001',
  projectId: 'p-1',
  createdBy: 'u-1',
  status: 'NEW',
  priority: 'MEDIUM',
  nature: 'PROGRAMME',
  title: 'Default title',
  description: 'Default description',
  createdAt: '2026-02-01T08:00:00.000Z',
  history: [],
  effortHours: 0,
  wricefId: 'W-001',
  module: 'ABAP',
  estimationHours: 8,
  complexity: 'SIMPLE',
  ...overrides,
});

describe('ManagerTicketsAPI backend contract', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a ticket with backend expected payload', async () => {
    const created = makeTicket();
    const createSpy = vi.spyOn(ODataTicketsAPI, 'create').mockResolvedValue(created);

    const result = await ManagerTicketsAPI.createTicket({
      projectId: 'p-1',
      createdBy: 'u-1',
      assignedTo: 'u-2',
      assignedToRole: 'CONSULTANT_TECHNIQUE',
      priority: 'HIGH',
      nature: 'WORKFLOW',
      title: '  New backend ticket  ',
      description: '  Description  ',
      dueDate: '2026-02-28',
      module: 'MM',
      complexity: 'COMPLEXE',
      estimationHours: 13,
      wricefId: 'WF-101',
      estimatedViaAbaque: true,
      creationComment: 'Created by manager',
    });

    expect(result).toBe(created);
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'p-1',
        createdBy: 'u-1',
        assignedTo: 'u-2',
        assignedToRole: 'CONSULTANT_TECHNIQUE',
        status: 'NEW',
        title: 'New backend ticket',
        description: 'Description',
        dueDate: '2026-02-28',
        wricefId: 'WF-101',
        estimatedViaAbaque: true,
      })
    );
  });

  it('updates status and appends a status-change history event', async () => {
    const ticket = makeTicket({
      id: 't-9',
      status: 'NEW',
      history: [
        {
          id: 'te-existing',
          timestamp: '2026-02-01T09:00:00.000Z',
          userId: 'u-1',
          action: 'CREATED',
        },
      ],
    });

    const updateSpy = vi
      .spyOn(ODataTicketsAPI, 'update')
      .mockResolvedValue(makeTicket({ ...ticket, status: 'IN_PROGRESS' }));

    await ManagerTicketsAPI.changeTicketStatus(ticket, 'IN_PROGRESS', 'u-manager');

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith(
      't-9',
      expect.objectContaining({
        status: 'IN_PROGRESS',
        history: expect.arrayContaining([
          expect.objectContaining({ id: 'te-existing', action: 'CREATED' }),
          expect.objectContaining({
            userId: 'u-manager',
            action: 'STATUS_CHANGE',
            fromValue: 'NEW',
            toValue: 'IN_PROGRESS',
          }),
        ]),
      })
    );
  });
});
