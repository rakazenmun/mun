export type Status = "todo" | "doing" | "done";

export interface Task {
  id: number;
  title: string;
  status: Status;
  tags: string[];
  due?: string;
}

export class Board {
  tasks: Task[] = [];
  next = 1;

  add(title: string, tags: string[] = []): Task {
    const task: Task = { id: this.next++, title, status: "todo", tags };
    this.tasks.push(task);
    return task;
  }

  find(id: number): Task {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) {
      throw new Error(`No task ${id}`);
    }
    return task;
  }

  move(id: number, status: Status): Task {
    const task = this.find(id);
    task.status = status;
    return task;
  }

  remove(id: number): void {
    const task = this.find(id);
    this.tasks.splice(this.tasks.indexOf(task), 1);
  }

  list(status?: Status): Task[] {
    if (status) {
      return this.tasks.filter((t) => t.status === status);
    }
    return this.tasks;
  }

  toJSON(): string {
    return JSON.stringify({ next: this.next, tasks: this.tasks });
  }

  static from(text: string): Board {
    const board = new Board();
    const data = JSON.parse(text);
    board.next = data.next;
    board.tasks = data.tasks;
    return board;
  }
}
