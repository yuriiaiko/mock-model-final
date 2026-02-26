// Repository abstraction layer backed by the OData API client.

import { Ticket } from '../types/entities';
import { TicketsAPI } from './odataClient';

export interface ITicketRepository {
  getAll(): Promise<Ticket[]>;
  getById(id: string): Promise<Ticket | null>;
  getByProject(projectId: string): Promise<Ticket[]>;
  create(ticket: Omit<Ticket, 'id' | 'createdAt'>): Promise<Ticket>;
  update(id: string, data: Partial<Ticket>): Promise<Ticket>;
  delete(id: string): Promise<void>;
}

export class ODataTicketRepository implements ITicketRepository {
  async getAll(): Promise<Ticket[]> {
    return await TicketsAPI.getAll();
  }

  async getById(id: string): Promise<Ticket | null> {
    return await TicketsAPI.getById(id);
  }

  async getByProject(projectId: string): Promise<Ticket[]> {
    return await TicketsAPI.getByProject(projectId);
  }

  async create(ticket: Omit<Ticket, 'id' | 'createdAt'>): Promise<Ticket> {
    return await TicketsAPI.create(ticket);
  }

  async update(id: string, data: Partial<Ticket>): Promise<Ticket> {
    return await TicketsAPI.update(id, data);
  }

  async delete(_id: string): Promise<void> {
    throw new Error('Ticket deletion endpoint is not implemented yet in TicketsAPI.');
  }
}

export const ticketRepository: ITicketRepository = new ODataTicketRepository();
