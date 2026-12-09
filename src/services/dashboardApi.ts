import type { MateriaKey } from "../../api/_classeviva.js";

export interface DashboardLesson {
  materia: MateriaKey;
  descrizione?: string;
  verifica?: boolean;
}

export interface DashboardEvent {
  data: string;
  materia: MateriaKey;
  tipo: "Verifica" | "Interrogazione";
  argomento?: string;
}

export interface DashboardResponse {
  date: string;
  student: {
    firstName: string;
    lastName: string;
  };
  lessons: DashboardLesson[];
  events: DashboardEvent[];
  updatedAt: string;
}

export async function fetchDashboardFromApi(dateIso: string): Promise<DashboardResponse> {
  const params = new URLSearchParams({ date: dateIso });
  const res = await fetch(`/api/dashboard?${params.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });

  if (!res.ok) {
    let message = `Errore server (${res.status})`;
    try {
      const errJson = (await res.json()) as { error?: string };
      if (errJson.error) message = errJson.error;
    } catch {
      // ignora errori di parsing sul corpo di errore
    }
    throw new Error(message);
  }

  return (await res.json()) as DashboardResponse;
}