/** Made-up people for sample screens: invented names on a reserved domain, so nobody real can be mistaken for one. */
const FIRST = ["Aarav", "Diya", "Kabir", "Meera", "Rohan", "Ananya", "Vivaan", "Isha", "Arjun", "Tara", "Nikhil", "Sana", "Dev", "Priya", "Farhan", "Lakshmi", "Harsh", "Neha", "Imran", "Kavya"];
const LAST = ["Sharma", "Iyer", "Khan", "Patel", "Das", "Reddy", "Nair", "Gupta", "Bose", "Kulkarni", "Singh", "Menon", "Joshi", "Fernandes", "Chauhan"];

export function samplePerson(index: number) {
  const first = FIRST[index % FIRST.length]!, last = LAST[(index * 7 + Math.floor(index / FIRST.length)) % LAST.length]!;
  return { name: `${first} ${last}`, email: `${first}.${last}${index}@example.test`.toLowerCase() };
}
