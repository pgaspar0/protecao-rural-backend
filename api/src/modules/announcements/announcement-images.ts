/**
 * Imagens que a app e a web já trazem (sem uploads): as duas fotografias da landing e os ícones
 * próprios da app. O front mostra a imagem pela chave; uma chave desconhecida é recusada aqui.
 */
export const ANNOUNCEMENT_IMAGE_KEYS = [
  'campo',
  'agricultora',
  'chuva',
  'lavras',
  'pagamentos',
  'apolice',
  'avisos',
  'ussd',
  'conversa',
  'simular',
] as const;

export type AnnouncementImageKey = (typeof ANNOUNCEMENT_IMAGE_KEYS)[number];
