import api from './api';

export type DocumentStatus =
  | 'queued'
  | 'extracting'
  | 'indexing'
  | 'ready'
  | 'failed';

export type ExtractionMethod = 'pymupdf' | 'ocrmypdf_tesseract';

export interface DocumentItem {
  id: string;
  user_id: string;
  title: string;
  storage_path: string;
  page_count: number;
  status: DocumentStatus;
  processing_stage: string | null;
  retry_count: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentDetailItem extends DocumentItem {
  signed_url: string | null;
}

export interface DocumentUploadResponse {
  id: string;
  title: string;
  status: DocumentStatus;
  processing_stage: string | null;
  page_count: number;
  message: string;
}

export interface DocumentRetryResponse {
  id: string;
  status: DocumentStatus;
  retry_count: number;
  processing_stage: string | null;
  message: string;
}

export interface DocumentPageItem {
  id: string | null;
  document_id: string;
  page_number: number;
  extraction_method: ExtractionMethod;
  raw_text: string;
  structured_blocks: Array<Record<string, unknown>> | null;
}

export interface DocumentOriginalResponse {
  document_id: string;
  title: string;
  page_count: number;
  pages: DocumentPageItem[];
}

export interface TopicFolderItem {
  id: string;
  document_id: string;
  name: string;
  description: string | null;
  page_numbers: number[];
  content_excerpt: string;
  sort_order: number;
}

export interface TopicSummaryItem {
  topic_name: string;
  summary: string;
  page_numbers: number[];
}

export interface DocumentSummaryItem {
  id: string;
  document_id: string;
  overview: string;
  topic_summaries: TopicSummaryItem[];
  created_at: string;
}

export interface ChatCitation {
  page_number: number;
  snippet: string;
  topic_name: string | null;
}

export interface ChatResponse {
  answer: string;
  citations: ChatCitation[];
  user_message_id: string | null;
  assistant_message_id: string | null;
}

export interface ChatMessageItem {
  id: string;
  document_id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: ChatCitation[];
  created_at: string;
}

export async function listDocuments(): Promise<DocumentItem[]> {
  const { data } = await api.get<DocumentItem[]>('/api/documents');
  return data;
}

export async function getDocumentDetail(
  documentId: string,
): Promise<DocumentDetailItem> {
  const { data } = await api.get<DocumentDetailItem>(
    `/api/documents/${documentId}`,
  );
  return data;
}

export async function getDocumentOriginal(
  documentId: string,
): Promise<DocumentOriginalResponse> {
  const { data } = await api.get<DocumentOriginalResponse>(
    `/api/documents/${documentId}/original`,
  );
  return data;
}

export async function getDocumentTopics(
  documentId: string,
): Promise<TopicFolderItem[]> {
  const { data } = await api.get<TopicFolderItem[]>(
    `/api/documents/${documentId}/topics`,
  );
  return data;
}

export async function getDocumentSummary(
  documentId: string,
): Promise<DocumentSummaryItem> {
  const { data } = await api.get<DocumentSummaryItem>(
    `/api/documents/${documentId}/summary`,
  );
  return data;
}

export async function getDocumentChatHistory(
  documentId: string,
): Promise<ChatMessageItem[]> {
  const { data } = await api.get<ChatMessageItem[]>(
    `/api/documents/${documentId}/chat`,
  );
  return data;
}

export async function askDocumentQuestion(
  documentId: string,
  question: string,
): Promise<ChatResponse> {
  const { data } = await api.post<ChatResponse>(
    `/api/documents/${documentId}/chat`,
    { question },
  );
  return data;
}

export async function uploadDocument(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<DocumentUploadResponse> {
  const formData = new FormData();
  formData.append('file', file);

  const { data } = await api.post<DocumentUploadResponse>(
    '/api/documents/upload',
    formData,
    {
      onUploadProgress: (progressEvent) => {
        if (!onProgress || !progressEvent.total) return;
        const pct = Math.min(
          100,
          Math.round((progressEvent.loaded * 100) / progressEvent.total),
        );
        onProgress(pct);
      },
    },
  );
  return data;
}

export async function retryDocument(
  documentId: string,
): Promise<DocumentRetryResponse> {
  const { data } = await api.post<DocumentRetryResponse>(
    `/api/documents/${documentId}/retry`,
  );
  return data;
}

export async function deleteDocument(documentId: string): Promise<void> {
  await api.delete(`/api/documents/${documentId}`);
}
