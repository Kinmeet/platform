/**
 * Whether the form on this page has had its answers kept (#308). The application's layout reads
 * it, so its header says "Back to the roles" rather than offering to leave answers that are
 * already sent. Reset when the form page goes, or a new set of answers is started.
 */
export const useFormSent = () => useState<boolean>('form-sent', () => false)
