import {
  AbaquesAPI as ODataAbaquesAPI,
  NotificationsAPI as ODataNotificationsAPI,
  ProjectsAPI as ODataProjectsAPI,
  TicketsAPI as ODataTicketsAPI,
  UsersAPI as ODataUsersAPI,
  type ODataRequestOptions,
} from '../../services/odataClient';
import {
  Abaque,
  Notification,
  Project,
  Ticket,
  TicketEvent,
  TicketStatus,
  User,
  UserRole,
} from '../../types/entities';

export interface ManagerTicketsBootstrapData {
  projects: Project[];
  users: User[];
  tickets: Ticket[];
}

export interface ManagerTicketCreateInput {
  projectId: string;
  createdBy: string;
  assignedTo?: string;
  assignedToRole?: UserRole;
  priority: Ticket['priority'];
  nature: Ticket['nature'];
  title: string;
  description: string;
  dueDate?: string;
  module: Ticket['module'];
  complexity: Ticket['complexity'];
  estimationHours: number;
  wricefId: string;
  estimatedViaAbaque?: boolean;
  creationComment?: string;
}

const buildStatusChangeEvent = (
  currentUserId: string,
  fromStatus: TicketStatus,
  toStatus: TicketStatus
): TicketEvent => ({
  id: `te${Date.now()}`,
  timestamp: new Date().toISOString(),
  userId: currentUserId,
  action: 'STATUS_CHANGE',
  fromValue: fromStatus,
  toValue: toStatus,
});

export const ManagerTicketsAPI = {
  async getBootstrapData(requestOptions?: ODataRequestOptions): Promise<ManagerTicketsBootstrapData> {
    const [projects, users, tickets] = await Promise.all([
      ODataProjectsAPI.list({ $orderby: 'name asc' }, requestOptions),
      ODataUsersAPI.getActive(requestOptions),
      ODataTicketsAPI.list({ $orderby: 'createdAt desc' }, requestOptions),
    ]);

    return {
      projects,
      users,
      tickets,
    };
  },

  async getAbaqueById(abaqueId: string): Promise<Abaque | null> {
    return await ODataAbaquesAPI.getById(abaqueId);
  },

  async createTicket(payload: ManagerTicketCreateInput): Promise<Ticket> {
    return await ODataTicketsAPI.create({
      projectId: payload.projectId,
      createdBy: payload.createdBy,
      assignedTo: payload.assignedTo,
      assignedToRole: payload.assignedToRole,
      priority: payload.priority,
      nature: payload.nature,
      status: 'NEW',
      title: payload.title.trim(),
      description: payload.description.trim(),
      dueDate: payload.dueDate,
      effortHours: 0,
      wricefId: payload.wricefId,
      module: payload.module,
      estimationHours: payload.estimationHours,
      complexity: payload.complexity,
      estimatedViaAbaque: Boolean(payload.estimatedViaAbaque),
      history: [
        {
          id: `te${Date.now()}`,
          timestamp: new Date().toISOString(),
          userId: payload.createdBy,
          action: 'CREATED',
          comment: payload.creationComment || 'Ticket created',
        },
      ],
    });
  },

  async updateTicket(id: string, payload: Partial<Ticket>): Promise<Ticket> {
    return await ODataTicketsAPI.update(id, payload);
  },

  async changeTicketStatus(
    ticket: Ticket,
    newStatus: TicketStatus,
    currentUserId: string
  ): Promise<Ticket> {
    return await ODataTicketsAPI.update(ticket.id, {
      status: newStatus,
      history: [...(ticket.history || []), buildStatusChangeEvent(currentUserId, ticket.status, newStatus)],
    });
  },

  async assignTicket(ticket: Ticket, assigneeId?: string, assigneeRole?: UserRole): Promise<Ticket> {
    return await ODataTicketsAPI.update(ticket.id, {
      assignedTo: assigneeId,
      assignedToRole: assigneeRole,
    });
  },

  async createNotification(
    payload: Omit<Notification, 'id' | 'createdAt'> & { createdAt?: string }
  ): Promise<Notification> {
    return await ODataNotificationsAPI.create(payload);
  },
};
