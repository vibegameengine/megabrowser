export type DownloadStatusFilter = 'all' | 'active' | 'paused' | 'done' | 'failed';
export type DownloadTypeFilter = 'all' | 'archive' | 'film' | 'file';

export interface DownloadsPageState {
  query: string;
  status: DownloadStatusFilter;
  type: DownloadTypeFilter;
  feedback: string;
}
