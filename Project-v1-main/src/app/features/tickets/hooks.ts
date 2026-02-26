import { useCallback, useEffect, useRef, useState } from 'react';
import { Project, Ticket, User } from '../../types/entities';
import { ManagerTicketsAPI } from './api';

const isAbortError = (error: unknown): boolean =>
  Boolean(
    error &&
      typeof error === 'object' &&
      'isAbort' in error &&
      (error as { isAbort?: boolean }).isAbort
  );

export const useManagerTicketsBootstrap = () => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const requestRef = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);

    try {
      const data = await ManagerTicketsAPI.getBootstrapData({ signal: controller.signal });
      if (controller.signal.aborted) return;

      setProjects(data.projects);
      setUsers(data.users);
      setTickets(data.tickets);
    } catch (error) {
      if (!isAbortError(error)) {
        console.error('[useManagerTicketsBootstrap] Failed to load bootstrap data', error);
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void reload();

    return () => {
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, [reload]);

  return {
    projects,
    setProjects,
    users,
    setUsers,
    tickets,
    setTickets,
    loading,
    reload,
  };
};

export const useManagerTicketsMutations = () => {
  return {
    createTicket: ManagerTicketsAPI.createTicket,
    updateTicket: ManagerTicketsAPI.updateTicket,
    changeTicketStatus: ManagerTicketsAPI.changeTicketStatus,
    assignTicket: ManagerTicketsAPI.assignTicket,
    getAbaqueById: ManagerTicketsAPI.getAbaqueById,
    createNotification: ManagerTicketsAPI.createNotification,
  };
};
