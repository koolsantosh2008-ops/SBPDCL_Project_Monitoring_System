/** Today's date (YYYY-MM-DD) in India, where all users work; the server clock is UTC. */
export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
